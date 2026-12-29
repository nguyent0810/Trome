/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Trome Peek ("Ghe xem"): Alt+Click on a web link asks the browser window to
 * show it in the Peek sheet instead of following it. Only trusted, plain
 * Alt+left clicks on http(s) links are taken; everything else is left to the
 * page and to Firefox's ClickHandler. The parent re-checks the URL.
 */

const { BrowserUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/BrowserUtils.sys.mjs",
);

const PEEK_ENABLED_PREF = "trome.peek.enabled";

function isWebUrl(href: string): boolean {
  try {
    const url = new URL(href);
    return (url.protocol === "https:" || url.protocol === "http:") &&
      url.hostname.length > 0;
  } catch {
    return false;
  }
}

export class NRPeekLinkChild extends JSWindowActorChild {
  handleEvent(event: Event): void {
    if (event.type !== "click") return;
    const click = event as MouseEvent;
    if (
      !click.isTrusted || click.defaultPrevented || click.button !== 0 ||
      !click.altKey || click.ctrlKey || click.metaKey || click.shiftKey
    ) {
      return;
    }
    if (!Services.prefs.getBoolPref(PEEK_ENABLED_PREF, true)) return;

    const [href, , principal] = BrowserUtils.hrefAndLinkNodeForClickEvent(
      click,
    ) as [string | null, Element | null, nsIPrincipal];
    if (!href || !isWebUrl(href)) return;
    try {
      Services.scriptSecurityManager.checkLoadURIStrWithPrincipal(
        principal,
        href,
      );
    } catch {
      return;
    }

    click.preventDefault();
    this.sendAsyncMessage("Peek:Open", { href });
  }
}
