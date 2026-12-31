/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * A chat app's notification click usually ends in its service worker
 * calling `clients.openWindow()`. Gecko answers that by asking the most
 * recent browser window's `browserDOMWindow.createContentWindow()` for a new
 * tab, with no address (it loads the address itself into whatever comes
 * back). This wraps that call: when the worker's origin and container are
 * those of a web panel, the panel is shown instead of a tab.
 *  - Panel loaded: its page is returned, and Gecko loads the address there,
 *    so the worker gets its window and the chat opens.
 *  - Panel asleep: it starts loading; no window can be handed over yet, so
 *    the worker's openWindow() fails and the app opens on its start page.
 * Any other call, or any failure, opens a tab as before.
 */

import type { BrowserDOMWindowLike } from "./type.ts";
import { scopeOrigin } from "./push-wake.ts";

/** nsIBrowserDOMWindow.OPEN_DEFAULTWINDOW. */
const OPEN_DEFAULTWINDOW = 0;

export type WorkerWindowRequest = { origin: string; userContextId: number };

/**
 * "context": a loaded page the address may load into. "shown": the panel
 * is shown but has no page yet. null: open a tab as usual.
 */
export type WorkerWindowRoute =
  | { kind: "context"; context: unknown }
  | { kind: "shown" }
  | null;

type PrincipalLike = {
  isContentPrincipal?: boolean;
  originNoSuffix?: string;
  originAttributes?: { userContextId?: number; privateBrowsingId?: number };
};

type OpenWindowInfoLike = { parent?: unknown; cancel?(): void } | null;

/**
 * The origin and container when a createContentWindow() call looks like a
 * service worker's openWindow(): no address yet, no opener, the default
 * place, a web page's principal, not private. Else null.
 */
export function workerWindowRequest(
  uri: unknown,
  openWindowInfo: unknown,
  where: unknown,
  principal: unknown,
): WorkerWindowRequest | null {
  if (uri !== null && uri !== undefined) return null;
  if (where !== OPEN_DEFAULTWINDOW) return null;
  if ((openWindowInfo as OpenWindowInfoLike)?.parent) return null;
  const p = principal as PrincipalLike | null;
  if (!p?.isContentPrincipal) return null;
  if ((p.originAttributes?.privateBrowsingId ?? 0) !== 0) return null;
  const origin = scopeOrigin(p.originNoSuffix);
  if (!origin) return null;
  return { origin, userContextId: p.originAttributes?.userContextId ?? 0 };
}

/** `original` with service worker windows offered to `route` first. */
export function routeWorkerWindows(
  original: BrowserDOMWindowLike,
  route: (request: WorkerWindowRequest) => WorkerWindowRoute,
): BrowserDOMWindowLike {
  const createContentWindow = (...args: unknown[]): unknown => {
    const [uri, openWindowInfo, where, , principal] = args;
    let routed: WorkerWindowRoute = null;
    try {
      const request = workerWindowRequest(
        uri,
        openWindowInfo,
        where,
        principal,
      );
      routed = request ? route(request) : null;
    } catch (error) {
      console.error("[PanelSidebar] worker window; opening a tab", error);
      routed = null;
    }
    if (routed?.kind === "context" && routed.context) return routed.context;
    if (routed?.kind === "shown") {
      // Tell Gecko no window is coming, so the worker's promise settles now.
      try {
        (openWindowInfo as OpenWindowInfoLike)?.cancel?.();
      } catch {
        // It also settles once the request is dropped.
      }
      return null;
    }
    return original.createContentWindow(...args);
  };
  return {
    QueryInterface: original.QueryInterface,
    createContentWindow,
    openURI: (...args) => original.openURI(...args),
    createContentWindowInFrame: (...args) =>
      original.createContentWindowInFrame(...args),
    openURIInFrame: (...args) => original.openURIInFrame(...args),
    canClose: () => original.canClose(),
    get tabCount() {
      return original.tabCount;
    },
  };
}

type BrowserWindowLike = { browserDOMWindow?: BrowserDOMWindowLike | null };

/**
 * Install on a browser window. Returns the function that puts the previous
 * `browserDOMWindow` back.
 */
export function routeWorkerWindowsToPanels(
  win: Window,
  route: (request: WorkerWindowRequest) => WorkerWindowRoute,
): () => void {
  const target = win as unknown as BrowserWindowLike;
  const original = target.browserDOMWindow;
  if (!original) return () => {};
  const wrapped = routeWorkerWindows(original, route);
  target.browserDOMWindow = wrapped;
  return () => {
    if (target.browserDOMWindow === wrapped) target.browserDOMWindow = original;
  };
}
