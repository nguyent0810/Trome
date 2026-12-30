/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Receives Alt+Click links from NRPeekLinkChild and hands them to the
 * window's Peek API (`window.gTromePeek`, browser-features/chrome/common/peek).
 * The content process is not trusted: the URL is re-checked here and loaded
 * with the clicking document's principal and container.
 */

type PeekWindow = Window & {
  gTromePeek?: {
    openPeek(
      url: string,
      opts?: { userContextId?: number; triggeringPrincipal?: nsIPrincipal },
    ): boolean;
  };
  openLinkIn?: (url: string, where: string, params: object) => void;
};

function isWebUrl(href: string): boolean {
  try {
    const url = new URL(href);
    return (url.protocol === "https:" || url.protocol === "http:") &&
      url.hostname.length > 0;
  } catch {
    return false;
  }
}

export class NRPeekLinkParent extends JSWindowActorParent {
  receiveMessage(message: { name: string; data?: unknown }): void {
    if (message.name !== "Peek:Open") return;
    const href = (message.data as { href?: unknown } | undefined)?.href;
    if (typeof href !== "string" || !isWebUrl(href)) return;

    const principal = this.manager?.documentPrincipal;
    if (!principal) return;
    try {
      Services.scriptSecurityManager.checkLoadURIStrWithPrincipal(
        principal,
        href,
      );
    } catch {
      return;
    }

    const browser = this.browsingContext?.top?.embedderElement as
      | (Element & { documentGlobal?: Window; ownerGlobal?: Window })
      | null;
    // Runtime 162 renamed ownerGlobal to documentGlobal.
    const inner = (browser?.documentGlobal ?? browser?.ownerGlobal ??
      browser?.ownerDocument?.defaultView) as PeekWindow | null | undefined;
    if (!inner) return;
    // Links in web panels live in a nested browser.xhtml; use the outer window.
    const win = ((inner.browsingContext as { topChromeWindow?: Window } | null)
      ?.topChromeWindow ?? inner) as PeekWindow;

    const userContextId = principal.originAttributes.userContextId ?? 0;
    const opened = win.gTromePeek?.openPeek(href, {
      userContextId,
      triggeringPrincipal: principal,
    }) ?? false;
    if (!opened) {
      // The child already stopped the click: open the link as a tab instead.
      win.openLinkIn?.(href, "tab", {
        triggeringPrincipal: principal,
        userContextId,
        relatedToCurrent: true,
      });
    }
  }
}
