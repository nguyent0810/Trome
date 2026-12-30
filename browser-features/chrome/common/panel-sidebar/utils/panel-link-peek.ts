/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Links a web panel opens in a new tab show in Peek ("Ghé xem") instead, so
 * the chat stays where it is. A web panel's page lives in a nested
 * browser.xhtml whose `browserDOMWindow` Gecko asks to open such links; it
 * normally sends them to the main window as tabs. This wraps it: a plain
 * new-tab link to an http(s) page goes to the main window's Peek when Peek
 * exists and accepts it, and everything else, including every case where
 * Peek is missing, switched off (`trome.peek.enabled`) or fails, opens as
 * before.
 *
 * Left alone: popups with window features (sign-in windows need their
 * opener), background and foreground tabs the user asked for with a
 * middle or Ctrl click, and blank windows a script fills in later.
 */

import type {
  BrowserDOMWindowLike,
  PanelPeekApi,
  PanelPeekRequest,
} from "./type.ts";

/** nsIBrowserDOMWindow.OPEN_NEWWINDOW / OPEN_NEWTAB. */
export const OPEN_NEWWINDOW = 2;
export const OPEN_NEWTAB = 3;

/** The address if Peek may show it: http(s) only. */
export function peekableUrl(spec: string | null | undefined): string | null {
  if (!spec) return null;
  try {
    const url = new URL(spec);
    return (url.protocol === "https:" || url.protocol === "http:") &&
        url.hostname
      ? spec
      : null;
  } catch {
    return null;
  }
}

/** Peek's window API (`window.gTromePeek`) when that feature is present. */
export function peekApiOf(win: unknown): PanelPeekApi | null {
  const api = (win as { gTromePeek?: { openPeek?: unknown } } | null)
    ?.gTromePeek;
  return api && typeof api.openPeek === "function" ? api as PanelPeekApi : null;
}

type FrameParams = Parameters<BrowserDOMWindowLike["openURIInFrame"]>[1];

function requestOf(params: FrameParams): PanelPeekRequest {
  return {
    userContextId: params?.openerOriginAttributes?.userContextId ?? 0,
    triggeringPrincipal: params?.triggeringPrincipal ?? null,
  };
}

/**
 * `original` with new-tab links offered to `tryPeek` first; true means Peek
 * showed it and no tab opens.
 */
export function interceptPanelNewTabs<T extends BrowserDOMWindowLike>(
  original: T,
  tryPeek: (url: string, request: PanelPeekRequest) => boolean,
): BrowserDOMWindowLike {
  const peeked = (
    uri: { spec: string } | null,
    params: FrameParams,
    where: number,
  ): boolean => {
    if (where !== OPEN_NEWTAB) return false;
    const url = peekableUrl(uri?.spec);
    if (!url) return false;
    try {
      return tryPeek(url, requestOf(params)) === true;
    } catch (error) {
      console.error("[PanelSidebar] Peek failed; opening a tab", error);
      return false;
    }
  };
  return {
    QueryInterface: original.QueryInterface,
    createContentWindow: (...args) => original.createContentWindow(...args),
    openURI: (...args) => original.openURI(...args),
    createContentWindowInFrame: (uri, params, where, flags, name) =>
      peeked(uri, params, where)
        ? null
        : original.createContentWindowInFrame(uri, params, where, flags, name),
    openURIInFrame: (uri, params, where, flags, name) =>
      peeked(uri, params, where)
        ? null
        : original.openURIInFrame(uri, params, where, flags, name),
    canClose: () => original.canClose(),
    get tabCount() {
      return original.tabCount;
    },
  };
}

type PanelChromeWindow =
  & Omit<Window, "browserDOMWindow" | "browsingContext">
  & {
    browserDOMWindow?: BrowserDOMWindowLike | null;
    browsingContext?: { topChromeWindow?: Window | null } | null;
  };

/**
 * In a web panel's nested window: send its new-tab links to the main
 * window's Peek (looked up at each click, so Peek may arrive or leave later).
 * `sourceLabel` names the app in Peek's bar ("mở từ Zalo").
 */
export function routePanelLinksToPeek(
  win: Window,
  sourceLabel: string,
): boolean {
  const panelWindow = win as unknown as PanelChromeWindow;
  const original = panelWindow.browserDOMWindow;
  if (!original) return false;
  panelWindow.browserDOMWindow = interceptPanelNewTabs(
    original,
    (url, request) => {
      const top = panelWindow.browsingContext?.topChromeWindow ?? null;
      const api = peekApiOf(top);
      return api
        ? api.openPeek(url, { ...request, sourceLabel }) === true
        : false;
    },
  );
  return true;
}
