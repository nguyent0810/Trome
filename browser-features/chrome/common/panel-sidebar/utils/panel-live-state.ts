/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Live state of this window's web panels: which ones are loaded, their page
 * title and unread count. The rail reads it for badges, tooltips and the
 * "sleeping" look; the Windows taskbar shows the window's total.
 *
 * Panels are read when something tells us they changed: a page title
 * change, a panel loading or unloading (see web-panel-live-events.ts). There
 * is no polling. The one timer left is a single follow-up read while a badge
 * waits to clear (settleUnread clears it only after the title has shown no
 * unread for CLEAR_UNREAD_AFTER_MS, as titles like Messenger's alternate
 * between a count and a message); it stops once the badge has settled.
 */

import { createEffect, createSignal, on, onCleanup } from "solid-js";
import { createRootHMR } from "@nora/solid-xul";
import { panelSidebarData } from "../data/data.ts";
import type { Panel, UnreadState, WebPanelLiveState } from "./type.ts";
import {
  CLEAR_UNREAD_AFTER_MS,
  formatBadge,
  NO_UNREAD,
  parseUnreadFromTitle,
  sameUnread,
  settleUnread,
  totalUnread,
} from "./unread-badge.ts";
import { getWebPanelContentBrowser } from "./web-panel-browser.ts";
import {
  appMutes,
  focusAllowedPanels,
  isFocusMode,
  isPanelQuiet,
} from "./focus-mode-state.ts";
import { PANEL_LIVE_STATE_EVENT } from "./web-panel-live-events.ts";
import { hasPushDot } from "./push-wake-state.ts";

const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs",
);

/** Delay of the follow-up read that lets a cleared badge go away. */
export const SETTLE_RECHECK_MS = CLEAR_UNREAD_AFTER_MS + 50;
/** Title bursts (several changes in one task) are read once. */
const COALESCE_MS = 50;

type LiveStates = ReadonlyMap<string, WebPanelLiveState>;

export const [panelLiveStates, setPanelLiveStates] = createRootHMR(
  () => createSignal<LiveStates>(new Map(), { equals: false }),
  import.meta.hot,
);

export function panelLiveState(panelId: string): WebPanelLiveState | null {
  return panelLiveStates().get(panelId) ?? null;
}

/** A sleeping app a push arrived for shows a dot (see push-wake-state.ts). */
const PUSH_DOT: UnreadState = { count: 0, dot: true };

export function panelUnread(panelId: string): UnreadState {
  return panelLiveState(panelId)?.unread ??
    (hasPushDot(panelId) ? PUSH_DOT : NO_UNREAD);
}

function readTitle(panel: Panel): string | null {
  const browser = getWebPanelContentBrowser(panel.id) as
    | (ReturnType<typeof getWebPanelContentBrowser> & {
      contentTitle?: string;
    })
    | null;
  if (!browser) {
    return null;
  }
  try {
    return browser.contentTitle ?? "";
  } catch {
    return "";
  }
}

/** Per panel: when its title went empty while a badge is still shown. */
const emptySince = new Map<string, number>();

/**
 * Read every web panel once; publish only when something changed.
 * Returns whether a badge still waits to clear (read again later).
 */
export function samplePanelLiveStates(): boolean {
  const previous = panelLiveStates();
  const next = new Map<string, WebPanelLiveState>();
  let changed = false;

  for (const panel of panelSidebarData()) {
    if (panel.type !== "web") {
      continue;
    }
    const title = readTitle(panel);
    if (title === null) {
      continue;
    }
    const before = previous.get(panel.id);
    const settled = settleUnread(
      before?.unread ?? NO_UNREAD,
      parseUnreadFromTitle(title),
      emptySince.get(panel.id) ?? null,
      Date.now(),
    );
    if (settled.emptySince === null) emptySince.delete(panel.id);
    else emptySince.set(panel.id, settled.emptySince);
    const state: WebPanelLiveState = { title, unread: settled.unread };
    if (
      !before || before.title !== title ||
      !sameUnread(before.unread, state.unread)
    ) {
      changed = true;
    }
    next.set(panel.id, state);
  }
  if (next.size !== previous.size) {
    changed = true;
  }
  for (const id of emptySince.keys()) {
    if (!next.has(id)) emptySince.delete(id);
  }
  if (changed) {
    setPanelLiveStates(next);
    updateTaskbarOverlay(next);
  }
  return emptySince.size > 0;
}

/**
 * Read panels whenever one announces a change; stops with the owning root.
 * Returns the function that schedules a read, for callers that know of a
 * change without an event.
 */
export function watchPanelLiveStates(): () => void {
  let readTimer: ReturnType<typeof setTimeout> | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  const read = () => {
    readTimer = null;
    if (settleTimer !== null) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
    if (samplePanelLiveStates()) {
      settleTimer = setTimeout(() => {
        settleTimer = null;
        schedule();
      }, SETTLE_RECHECK_MS);
    }
  };
  const schedule = () => {
    if (readTimer === null) readTimer = setTimeout(read, COALESCE_MS);
  };
  document?.addEventListener(PANEL_LIVE_STATE_EVENT, schedule);
  // Focus mode and muted apps leave the taskbar count; ending them shows it
  // again.
  createEffect(
    on(
      [isFocusMode, appMutes, focusAllowedPanels],
      () => updateTaskbarOverlay(panelLiveStates()),
      {
        defer: true,
      },
    ),
  );
  onCleanup(() => {
    document?.removeEventListener(PANEL_LIVE_STATE_EVENT, schedule);
    if (readTimer !== null) clearTimeout(readTimer);
    if (settleTimer !== null) clearTimeout(settleTimer);
    clearTaskbarOverlay();
  });
  schedule();
  return schedule;
}

// ---------------------------------------------------------------------------
// Windows taskbar overlay: the window's total unread count over its icon.
// Best effort: any failure leaves the taskbar as it is.
// ---------------------------------------------------------------------------

type OverlayController = {
  setOverlayIcon(icon: unknown, description: string): void;
};

let overlayController: OverlayController | null | undefined;
let lastOverlayText = "";

function getOverlayController(): OverlayController | null {
  if (overlayController !== undefined) {
    return overlayController;
  }
  overlayController = null;
  try {
    if (AppConstants.platform !== "win") {
      return null;
    }
    const taskbar = Cc["@mozilla.org/windows-taskbar;1"].getService(
      Ci.nsIWinTaskbar,
    ) as unknown as {
      available: boolean;
      getOverlayIconController(docShell: unknown): OverlayController;
    };
    if (taskbar.available) {
      overlayController = taskbar.getOverlayIconController(
        (window as unknown as { docShell: unknown }).docShell,
      );
    }
  } catch (error) {
    console.warn("[PanelSidebar] Taskbar overlay unavailable", error);
  }
  return overlayController;
}

function drawBadgePng(text: string): Promise<ArrayBuffer> {
  const size = 32;
  const canvas = document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "canvas",
  ) as HTMLCanvasElement;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#e5303f";
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = `bold ${text.length > 2 ? 13 : 19}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, size / 2, size / 2 + 1);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        blob.arrayBuffer().then(resolve, reject);
      } else {
        reject(new Error("canvas.toBlob returned null"));
      }
    }, "image/png");
  });
}

function setOverlay(text: string): void {
  const controller = getOverlayController();
  if (!controller || text === lastOverlayText) {
    return;
  }
  lastOverlayText = text;
  if (!text) {
    try {
      controller.setOverlayIcon(null, "");
    } catch (error) {
      console.warn("[PanelSidebar] Failed to clear taskbar overlay", error);
    }
    return;
  }
  drawBadgePng(text).then((buffer) => {
    if (lastOverlayText !== text) {
      return;
    }
    const imgTools = Cc["@mozilla.org/image/tools;1"].getService(
      Ci.imgITools,
    ) as unknown as {
      decodeImageFromArrayBuffer(buffer: ArrayBuffer, type: string): unknown;
    };
    const image = imgTools.decodeImageFromArrayBuffer(buffer, "image/png");
    controller.setOverlayIcon(image, `${text} unread`);
  }).catch((error) => {
    console.warn("[PanelSidebar] Failed to set taskbar overlay", error);
  });
}

function updateTaskbarOverlay(states: LiveStates): void {
  const total = totalUnread(
    [...states].filter(([id]) => !isPanelQuiet(id)).map(([, s]) => s.unread),
  );
  setOverlay(formatBadge(total));
}

function clearTaskbarOverlay(): void {
  setOverlay("");
}
