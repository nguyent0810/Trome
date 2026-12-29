/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Mobile user agent of a web panel, set on its own browsing context as the
 * responsive design mode does. Gecko then sends it in every request of the
 * panel (documents, subresources, reloads) and reports it to the page's
 * `navigator.userAgent`; other tabs and panels keep the normal one. No HTTP
 * observer runs for the rest of the browser.
 *
 * Not covered, as with the HTTP observer before: service workers are shared
 * by every tab of a site, so their own requests and `navigator.userAgent`
 * keep the browser's agent.
 */

/** Android user agent that sites answer with their mobile layout. */
export const MOBILE_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Mobile Safari/537.36 Edg/114.0.1823.79";

/** Override for a panel: the mobile agent, or "" for the browser's own. */
export function userAgentOverrideFor(
  mobile: boolean | null | undefined,
): string {
  return mobile === true ? MOBILE_USER_AGENT : "";
}

type UserAgentBrowser = {
  browsingContext?: { customUserAgent: string } | null;
};

/**
 * Apply the panel's agent to its content browser. Call before the first
 * load; a change applies from the next load, so reload after it.
 * Returns false when the browser has no browsing context yet.
 */
export function applyWebPanelUserAgent(
  browser: UserAgentBrowser,
  mobile: boolean | null | undefined,
): boolean {
  const context = browser.browsingContext;
  if (!context) return false;
  const wanted = userAgentOverrideFor(mobile);
  if (context.customUserAgent !== wanted) {
    context.customUserAgent = wanted;
  }
  return true;
}
