/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Gecko side of sleep snapshots (see panel-snapshot.ts): take the picture
 * as a panel that may sleep leaves view, show it when it wakes.
 *
 * Nothing runs while no panel can sleep (idle unload off, or every panel
 * kept running): no capture, listener, timer or element.
 */

import i18next from "i18next";
import { createEffect, createRoot, on } from "solid-js";
import { selectedPanelId } from "../data/data.ts";
import { isPanelHushedByFocus } from "./focus-mode-state.ts";
import { poppedOutWindow } from "./popped-out.ts";
import {
  SLEEP_SNAPSHOT_CAPTURE_TIMEOUT_MS,
  SLEEP_SNAPSHOT_MAX_SHOW_MS,
  SLEEP_SNAPSHOT_PREF,
  SLEEP_SNAPSHOT_QUALITY,
  type SleepSnapshot,
  type SleepSnapshotRect,
  sleepSnapshotScale,
  sleepSnapshotSkipReason,
  SleepSnapshotStore,
  sleepSnapshotTag,
} from "./panel-snapshot.ts";
import type { Panel } from "./type.ts";
import { getWebPanelContentBrowser } from "./web-panel-browser.ts";
import { PANEL_LIVE_STATE_EVENT } from "./web-panel-live-events.ts";
import overlayStyle from "../components/panel-snapshot.css?inline";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const OVERLAY_CLASS = "trome-wake-snapshot";
const STYLE_ID = "trome-wake-snapshot-style";
/** nsIWebProgressListener / nsIWebProgress flags. */
const STATE_STOP = 0x00000010;
const STATE_IS_WINDOW = 0x00080000;
const NOTIFY_STATE_WINDOW = 0x00000008;

type SnapshotBrowser = XULBrowserElement & {
  browsingContext?: {
    currentWindowGlobal?: {
      drawSnapshot(
        rect: DOMRect | null,
        scale: number,
        backgroundColor: string,
      ): Promise<ImageBitmap>;
    } | null;
  } | null;
  contentTitle?: string;
  currentURI?: nsIURI;
};

type ProgressTarget = {
  addProgressListener(listener: object, mask: number): void;
  removeProgressListener(listener: object): void;
};

function progressOf(browser: SnapshotBrowser | null): ProgressTarget | null {
  return ((browser as { webProgress?: unknown } | null)?.webProgress ??
    null) as ProgressTarget | null;
}

type StatsWindow = Window & {
  floorpPanelSleepSnapshotStats?: () => Record<string, number | string>;
};

/** Pictures of this window's sleeping panels. */
const store = new SleepSnapshotStore();
let clearsOnUnload = false;

/** Per panel, its last capture: ms spent, bytes kept (for measuring). */
type CaptureStats = {
  captureMs: number;
  encodeMs: number;
  bytes: number;
  type: string;
  width: number;
  height: number;
};
const captureStats = new Map<string, CaptureStats>();

/** Bytes of pictures this window holds now (for measuring). */
export function sleepSnapshotBytes(): number {
  return store.totalBytes;
}

function enabled(): boolean {
  return Services.prefs.getBoolPref(SLEEP_SNAPSHOT_PREF, true);
}

function isPrivate(win: Window): boolean {
  const { PrivateBrowsingUtils } = ChromeUtils.importESModule(
    "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
  );
  return PrivateBrowsingUtils.isWindowPrivate(win);
}

/** Screen, window or tab sharing anywhere; unreadable counts as sharing. */
function screenSharing(): boolean {
  try {
    const { webrtcUI } = ChromeUtils.importESModule(
      "resource:///modules/webrtcUI.sys.mjs",
    ) as {
      webrtcUI: {
        getActiveStreams(
          camera: boolean,
          microphone: boolean,
          screen: boolean,
          tab: boolean,
          window: boolean,
        ): unknown[];
      };
    };
    return webrtcUI.getActiveStreams(false, false, true, true, true).length >
      0;
  } catch {
    return true;
  }
}

function skipReason(panel: Panel, win: Window) {
  return sleepSnapshotSkipReason({
    enabled: enabled(),
    panelType: panel.type,
    privateWindow: isPrivate(win),
    hushedByFocus: isPanelHushedByFocus(panel.id),
    screenSharing: screenSharing(),
    poppedOut: poppedOutWindow(panel.id) !== null,
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function toBlob(
  canvas: HTMLCanvasElement,
  type: string,
): Promise<Blob | null> {
  return new Promise((resolve) =>
    canvas.toBlob(resolve, type, SLEEP_SNAPSHOT_QUALITY)
  );
}

/**
 * Picture of the page as last laid out, encoded. Null when the panel shows
 * nothing (no page, zero size) or drawing fails.
 */
async function drawPanel(
  browser: SnapshotBrowser,
  win: Window,
): Promise<
  { blob: Blob; rect: SleepSnapshotRect; stats: CaptureStats } | null
> {
  const windowGlobal = browser.browsingContext?.currentWindowGlobal;
  if (!windowGlobal || browser.currentURI?.spec === "about:blank") {
    return null;
  }
  const rect = browser.getBoundingClientRect();
  const scale = sleepSnapshotScale(
    rect.width,
    rect.height,
    win.devicePixelRatio,
  );
  if (scale === 0) return null;

  const started = performance.now();
  const bitmap = await windowGlobal.drawSnapshot(
    new DOMRect(0, 0, rect.width, rect.height),
    scale,
    "white",
  );
  const drawn = performance.now();
  try {
    const canvas = win.document.createElementNS(
      HTML_NS,
      "canvas",
    ) as HTMLCanvasElement;
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    let blob = await toBlob(canvas, "image/webp");
    if (!blob || blob.type !== "image/webp") {
      blob = await toBlob(canvas, "image/jpeg");
    }
    canvas.width = canvas.height = 0;
    if (!blob) return null;
    const stats: CaptureStats = {
      captureMs: drawn - started,
      encodeMs: performance.now() - drawn,
      bytes: blob.size,
      type: blob.type,
      width: bitmap.width,
      height: bitmap.height,
    };
    // Where the page sits in its panel window, hence in the panel.
    const at = {
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
    };
    return { blob, rect: at, stats };
  } finally {
    bitmap.close();
  }
}

/**
 * Take the picture of a panel leaving view that may go to sleep, while it
 * is still laid out (once hidden it has no height to draw). Kept only while
 * `stillHidden()`; replaced by the next one, dropped when the panel comes
 * back before sleeping (dropSleepSnapshot).
 */
export function captureSleepSnapshot(
  panel: Panel,
  win: Window,
  stillHidden: () => boolean,
): void {
  store.drop(panel.id);
  if (skipReason(panel, win) !== null) return;
  const browser = getWebPanelContentBrowser(panel.id, win) as
    | SnapshotBrowser
    | null;
  if (!browser) return;
  withTimeout(drawPanel(browser, win), SLEEP_SNAPSHOT_CAPTURE_TIMEOUT_MS)
    .then((picture) => {
      if (!picture || win.closed || !stillHidden()) return;
      store.put(panel.id, {
        blob: picture.blob,
        tag: sleepSnapshotTag(panel),
        rect: picture.rect,
      });
      captureStats.set(panel.id, picture.stats);
      if (!clearsOnUnload) {
        clearsOnUnload = true;
        win.addEventListener("unload", () => store.clear(), { once: true });
        // For measuring from the browser console; set once a picture exists.
        (win as StatsWindow).floorpPanelSleepSnapshotStats = () => ({
          captures: JSON.stringify(Object.fromEntries(captureStats)),
          count: store.size,
          totalBytes: store.totalBytes,
        });
      }
    })
    .catch((error) => {
      console.warn("[PanelSnapshot] capture failed", panel.id, error);
    });
}

/** A panel's kept picture, without taking it (for tests and measuring). */
export function peekSleepSnapshot(panelId: string): SleepSnapshot | undefined {
  return store.peek(panelId);
}

/** Forget a panel's picture (deleted, or loaded out of view). */
export function dropSleepSnapshot(panelId: string): void {
  store.drop(panelId);
}

const shown = new Map<string, () => void>();

/** Remove a panel's overlay now, if it shows one. */
export function hideWakeSnapshot(panelId: string): void {
  shown.get(panelId)?.();
}

function ensureStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElementNS(HTML_NS, "style") as HTMLStyleElement;
  style.id = STYLE_ID;
  style.textContent = overlayStyle;
  doc.head?.appendChild(style) ?? doc.documentElement?.appendChild(style);
}

/**
 * Called when a panel's browser is created. Shown in view with a picture:
 * the picture covers the panel, dimmed, until the page has painted after it
 * loaded or changed its title (SLEEP_SNAPSHOT_MAX_SHOW_MS at most). Loaded
 * out of view: the picture is dropped.
 */
export function showWakeSnapshot(
  panel: Panel,
  win: Window,
  inView: boolean,
): void {
  // A picture of another site or container is not shown.
  const picture = store.take(panel.id, sleepSnapshotTag(panel));
  if (!picture || !inView || skipReason(panel, win) !== null) return;
  const doc = win.document;
  const box = doc.getElementById("panel-sidebar-browser-box");
  const host = doc.getElementById(`sidebar-panel-${panel.id}`);
  if (!box || !host) return;
  hideWakeSnapshot(panel.id);
  ensureStyle(doc);

  const url = URL.createObjectURL(picture.blob);
  const overlay = doc.createElementNS(HTML_NS, "div") as HTMLDivElement;
  overlay.className = OVERLAY_CLASS;
  overlay.setAttribute("aria-hidden", "true");
  overlay.dataset.panelId = panel.id;
  // Slightly dimmed: a still picture, not the live app.
  overlay.style.backgroundImage =
    `linear-gradient(rgba(0, 0, 0, 0.16), rgba(0, 0, 0, 0.16)), url("${url}")`;
  // Over the page only, where it was drawn: not the panel's own toolbar.
  const hostRect = host.getBoundingClientRect();
  const { x, y, width, height } = picture.rect;
  const shownWidth = Math.max(0, Math.min(width, hostRect.width - x));
  const shownHeight = Math.max(0, Math.min(height, hostRect.height - y));
  Object.assign(overlay.style, {
    left: `${hostRect.left + x}px`,
    top: `${hostRect.top + y}px`,
    width: `${shownWidth}px`,
    height: `${shownHeight}px`,
    backgroundSize: `100% 100%, ${width}px ${height}px`,
  });
  const label = doc.createElementNS(HTML_NS, "div") as HTMLDivElement;
  label.className = `${OVERLAY_CLASS}-label`;
  label.textContent = i18next.t("panelSidebar.wakeSnapshot.reopening");
  overlay.appendChild(label);
  box.appendChild(overlay);

  let contentBrowser: SnapshotBrowser | null = null;
  let finished = false;
  let disposeRoot: (() => void) | null = null;
  const progress = {
    QueryInterface: ChromeUtils.generateQI([
      "nsIWebProgressListener",
      "nsISupportsWeakReference",
    ]),
    onStateChange(
      webProgress: { isTopLevel: boolean },
      _request: unknown,
      flags: number,
    ) {
      const done = STATE_STOP | STATE_IS_WINDOW;
      if (
        webProgress.isTopLevel && (flags & done) === done &&
        contentBrowser?.currentURI?.spec !== "about:blank"
      ) {
        afterPaint();
      }
    },
  };
  const onLiveState = () => {
    const browser = getWebPanelContentBrowser(panel.id, win) as
      | SnapshotBrowser
      | null;
    if (browser && browser !== contentBrowser) {
      progressOf(contentBrowser)?.removeProgressListener(progress);
      contentBrowser = browser;
      progressOf(browser)?.addProgressListener(
        progress,
        NOTIFY_STATE_WINDOW,
      );
    }
    if (
      browser?.contentTitle && browser.currentURI?.spec !== "about:blank"
    ) {
      afterPaint();
    }
  };
  let painting = false;
  // Two frames: the content's new layers reach the screen.
  const afterPaint = () => {
    if (painting || finished) return;
    painting = true;
    win.requestAnimationFrame(() => win.requestAnimationFrame(finish));
  };
  const timer = setTimeout(() => finish(), SLEEP_SNAPSHOT_MAX_SHOW_MS);
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    shown.delete(panel.id);
    host.removeEventListener(PANEL_LIVE_STATE_EVENT, onLiveState);
    try {
      progressOf(contentBrowser)?.removeProgressListener(progress);
    } catch {
      // The panel already unloaded.
    }
    disposeRoot?.();
    overlay.classList.add(`${OVERLAY_CLASS}-gone`);
    const remove = () => {
      overlay.remove();
      URL.revokeObjectURL(url);
    };
    const reduced = win.matchMedia("(prefers-reduced-motion: reduce)")
      ?.matches;
    if (reduced) remove();
    else setTimeout(remove, 150);
  };
  shown.set(panel.id, finish);
  host.addEventListener(PANEL_LIVE_STATE_EVENT, onLiveState);
  // Another panel shown, or the sidebar closed: the picture goes too.
  createRoot((dispose) => {
    disposeRoot = dispose;
    createEffect(
      on(selectedPanelId, (id) => {
        if (id !== panel.id) finish();
      }, { defer: true }),
    );
  });
}
