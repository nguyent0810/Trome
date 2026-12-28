/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Live state of this window's web panels: which ones are loaded, their page
 * title and unread count. The rail reads it for badges, tooltips and the
 * "sleeping" look; the Windows taskbar shows the window's total.
 *
 * Titles are sampled every two seconds rather than through title events: a
 * panel's inner window is torn down and rebuilt on unload, user-agent changes
 * and re-renders, and a few property reads per tick cost nothing measurable.
 */

import { createEffect, createSignal, on, onCleanup } from "solid-js";
import { createRootHMR } from "@nora/solid-xul";
import { panelSidebarData } from "../data/data.ts";
import type { Panel, UnreadState, WebPanelLiveState } from "./type.ts";
import {
  formatBadge,
  NO_UNREAD,
  parseUnreadFromTitle,
  sameUnread,
  settleUnread,
  totalUnread,
} from "./unread-badge.ts";
import { getWebPanelContentBrowser } from "./web-panel-browser.ts";
import { isFocusMode } from "./focus-mode-state.ts";

const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs",
);

const SAMPLE_INTERVAL_MS = 2000;

type LiveStates = ReadonlyMap<string, WebPanelLiveState>;

export const [panelLiveStates, setPanelLiveStates] = createRootHMR(
  () => createSignal<LiveStates>(new Map(), { equals: false }),
  import.meta.hot,
);

export function panelLiveState(panelId: string): WebPanelLiveState | null {
  return panelLiveStates().get(panelId) ?? null;
}

export function panelUnread(panelId: string): UnreadState {
  return panelLiveState(panelId)?.unread ?? NO_UNREAD;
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

/** Per panel: empty samples seen in a row while a badge is still shown. */
const emptyStreaks = new Map<string, number>();

/** Read every web panel once; publish only when something changed. */
export function samplePanelLiveStates(): void {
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
      emptyStreaks.get(panel.id) ?? 0,
    );
    emptyStreaks.set(panel.id, settled.emptyStreak);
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
  for (const id of emptyStreaks.keys()) {
    if (!next.has(id)) emptyStreaks.delete(id);
  }
  if (changed) {
    setPanelLiveStates(next);
    updateTaskbarOverlay(next);
  }
}

/** Start sampling for this window; stops with the owning root. */
export function watchPanelLiveStates(): void {
  const timer = setInterval(samplePanelLiveStates, SAMPLE_INTERVAL_MS);
  // Focus mode hides the taskbar count; leaving it shows the count again.
  createEffect(
    on(isFocusMode, () => updateTaskbarOverlay(panelLiveStates()), {
      defer: true,
    }),
  );
  onCleanup(() => {
    clearInterval(timer);
    clearTaskbarOverlay();
  });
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
  if (isFocusMode()) {
    setOverlay("");
    return;
  }
  const total = totalUnread([...states.values()].map((s) => s.unread));
  setOverlay(formatBadge(total));
}

function clearTaskbarOverlay(): void {
  setOverlay("");
}
