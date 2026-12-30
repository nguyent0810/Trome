/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Receives Alt+Click links from NRPeekLinkChild and hands them to the
 * window's Peek API (`window.gTromePeek`, browser-features/chrome/common/peek).
 * The content process is not trusted: the URL, the sender (selected tab or
 * the Peek sheet) and the user activation are checked here; anything else is
 * ignored without a fallback. The page loads with the clicking document's
 * principal and container.
 */

import { acceptPeekRequest } from "./NRPeekLinkPolicy.ts";

type PeekWindow = Window & {
  gBrowser?: { selectedBrowser?: Element };
  gTromePeek?: {
    openPeek(
      url: string,
      opts?: { userContextId?: number; triggeringPrincipal?: nsIPrincipal },
    ): boolean;
    hasRecentAltClick?(): boolean;
  };
};

export class NRPeekLinkParent extends JSWindowActorParent {
  receiveMessage(message: { name: string; data?: unknown }): void {
    if (message.name !== "Peek:Open") return;
    const principal = this.manager?.documentPrincipal;
    if (!principal) return;

    const browser = this.browsingContext?.top?.embedderElement as
      | (Element & { documentGlobal?: Window; ownerGlobal?: Window })
      | null;
    // Runtime 162 renamed ownerGlobal to documentGlobal.
    const inner = (browser?.documentGlobal ?? browser?.ownerGlobal ??
      browser?.ownerDocument?.defaultView) as PeekWindow | null | undefined;
    if (!browser || !inner) return;

    // Links in web panels live in a nested browser.xhtml; use the outer window.
    const win = ((inner.browsingContext as { topChromeWindow?: Window } | null)
      ?.topChromeWindow ?? inner) as PeekWindow;

    const href = acceptPeekRequest({
      href: (message.data as { href?: unknown } | undefined)?.href,
      fromActiveBrowser: inner.gBrowser?.selectedBrowser === browser ||
        browser.classList.contains("trome-peek-browser"),
      // Gecko 162 exposes no user activation on WindowContext to JS: the
      // chrome window vouches with its own trusted Alt+mousedown instead.
      hasUserActivation: win.gTromePeek?.hasRecentAltClick?.() === true,
    });
    if (!href) return;
    try {
      Services.scriptSecurityManager.checkLoadURIStrWithPrincipal(
        principal,
        href,
      );
    } catch {
      return;
    }

    win.gTromePeek?.openPeek(href, {
      userContextId: principal.originAttributes.userContextId ?? 0,
      triggeringPrincipal: principal,
    });
  }
}
