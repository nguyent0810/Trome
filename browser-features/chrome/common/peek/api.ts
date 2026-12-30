// SPDX-License-Identifier: MPL-2.0

/**
 * Public entry for other chrome features (see README.md):
 *
 *   import { openPeek } from "#features-chrome/common/peek/api.ts";
 *   if (!openPeek(url, { userContextId, sourceLabel: "Zalo" })) openTab(url);
 *
 * Nothing is created until the first openPeek(); closing removes it all.
 */
import { createPeekController, type PeekController } from "./controller.ts";
import { isRecentAltClick, PEEK_ENABLED_PREF, peekKeyDecision } from "./policy.ts";
import { PEEK_ROOT_ID, PeekSheetView } from "./view.ts";
import type { PeekApi, PeekOpenOptions, PeekView, PeekViewActions } from "./types.ts";
import style from "./style.css?inline";

const STYLE_ID = "trome-peek-style";

function ensureStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const el = doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
  el.id = STYLE_ID;
  el.textContent = style;
  (doc.head ?? doc.documentElement)?.appendChild(el);
}

function createWindowController(win: Window): PeekController {
  let controller: PeekController;
  type GeckoKeyEvent = KeyboardEvent & {
    isReplyEventFromRemoteContent?: boolean;
    isWaitingReplyFromRemoteContent?: boolean;
    requestReplyFromRemoteContent?: () => void;
  };
  // Bubble phase on the window: only keys whose focus is inside the sheet.
  const onKey = (event: GeckoKeyEvent) => {
    const root = win.document.getElementById(PEEK_ROOT_ID);
    const target = event.target as (Element & { isRemoteBrowser?: boolean }) | null;
    const decision = peekKeyDecision({
      inPeek: !!root && !!target && root.contains(target),
      defaultPrevented: event.defaultPrevented,
      remoteTarget: target?.isRemoteBrowser === true,
      isReply: event.isReplyEventFromRemoteContent === true,
    }, event);
    if (decision === "wait") {
      // Let the page in Peek handle the key first; Gecko replies if it didn't.
      if (!event.isWaitingReplyFromRemoteContent) {
        event.requestReplyFromRemoteContent?.();
      }
      return;
    }
    if (decision === "handle" && controller.handleKey(event)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  controller = createPeekController({
    isEnabled: () => Services.prefs.getBoolPref(PEEK_ENABLED_PREF, true),
    createView(actions: PeekViewActions): PeekView {
      ensureStyle(win.document);
      const sheet = new PeekSheetView(win, actions);
      win.addEventListener("keydown", onKey);
      return {
        load: (url, opts) => sheet.load(url, opts),
        openAsTab: () => sheet.openAsTab(),
        splitWithCurrent: () => sheet.splitWithCurrent(),
        destroy: () => {
          win.removeEventListener("keydown", onKey);
          sheet.destroy();
        },
      };
    },
  });
  return controller;
}

const controllers = new WeakMap<Window, PeekController>();

function controllerFor(win: Window): PeekController {
  let controller = controllers.get(win);
  if (!controller) {
    controller = createWindowController(win);
    controllers.set(win, controller);
  }
  return controller;
}

function currentWindow(): Window {
  return globalThis as unknown as Window;
}

export function openPeek(url: string, opts?: PeekOpenOptions, win = currentWindow()): boolean {
  return controllerFor(win).openPeek(url, opts);
}

export function closePeek(win = currentWindow()): void {
  controllers.get(win)?.closePeek();
}

export function isPeekOpen(win = currentWindow()): boolean {
  return controllers.get(win)?.isPeekOpen() ?? false;
}

const lastAltClick = new WeakMap<Window, number>();

/**
 * Remember trusted Alt+left mousedowns on content browsers (the parent's own
 * input, which a content process cannot fake). Returns the remover.
 */
export function watchAltClicks(win: Window): () => void {
  const onDown = (event: MouseEvent) => {
    const target = event.target as { isRemoteBrowser?: boolean } | null;
    if (
      event.isTrusted && event.altKey && event.button === 0 &&
      target?.isRemoteBrowser === true
    ) {
      lastAltClick.set(win, performance.now());
    }
  };
  win.addEventListener("mousedown", onDown, true);
  return () => win.removeEventListener("mousedown", onDown, true);
}

/** The same API bound to one window, published as `window.gTromePeek`. */
export function peekApiFor(win: Window): PeekApi {
  return {
    openPeek: (url, opts) => openPeek(url, opts, win),
    closePeek: () => closePeek(win),
    isPeekOpen: () => isPeekOpen(win),
    hasRecentAltClick: () =>
      isRecentAltClick(lastAltClick.get(win) ?? null, performance.now()),
  };
}

export type { PeekApi, PeekOpenOptions } from "./types.ts";
