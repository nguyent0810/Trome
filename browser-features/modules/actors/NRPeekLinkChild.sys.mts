/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Trome Peek ("Ghe xem"): Alt+Click on a web link asks the browser window to
 * show it in the Peek sheet instead of following it. The listener runs in
 * the bubble phase at the window root, after the page's own handlers, so a
 * page that handles the click (preventDefault/stopPropagation) keeps it.
 * Decisions live in NRPeekLinkPolicy.ts; the parent re-checks everything.
 */

import { PEEK_ENABLED_PREF, shouldPeekClick } from "./NRPeekLinkPolicy.ts";

const { BrowserUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/BrowserUtils.sys.mjs",
);

/** SANDBOXED_AUXILIARY_NAVIGATION: the frame may not open new windows. */
const SANDBOX_NO_POPUPS = 0x2;

export class NRPeekLinkChild extends JSWindowActorChild {
  handleEvent(event: Event): void {
    if (event.type !== "click") return;
    // Cheapest checks first: pref off or no Alt means nothing else runs.
    if (!Services.prefs.getBoolPref(PEEK_ENABLED_PREF, true)) return;
    const click = event as MouseEvent;
    if (!click.altKey) return;

    const [href, node, principal] = BrowserUtils.hrefAndLinkNodeForClickEvent(
      click,
    ) as [string | null, Element | null, nsIPrincipal];
    const doc = (node?.ownerDocument ?? this.document) as
      | (Document & { sandboxFlags?: number })
      | null;
    const facts = {
      enabled: true,
      isTrusted: click.isTrusted,
      defaultPrevented: click.defaultPrevented,
      button: click.button,
      altKey: click.altKey,
      ctrlKey: click.ctrlKey,
      metaKey: click.metaKey,
      shiftKey: click.shiftKey,
      href,
      hasDownload: !!node?.hasAttribute?.("download"),
      sandboxBlocksPopups: ((doc?.sandboxFlags ?? 0) & SANDBOX_NO_POPUPS) !== 0,
    };
    if (!shouldPeekClick(facts) || !href) return;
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
