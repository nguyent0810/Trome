// SPDX-License-Identifier: MPL-2.0

/**
 * Who may use the NRStartPage API (top sites, local folder images, the
 * social rail with message titles). Only the start page itself: a web page
 * can reach about:blank or about:srcdoc documents same-origin with itself,
 * so "any about: page" is not a safe test.
 */
export type StartPageCaller = {
  url: string;
  isSystemPrincipal: boolean;
  /** `nora.dev.allow_http_loader`: the dev server may serve the page. */
  devLoaderAllowed: boolean;
  /** Port of this launch's newtab dev server, e.g. "5186". */
  devNewtabPort: string;
};

const START_ABOUT_PAGES = new Set(["newtab", "home"]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isTrustedStartPage(caller: StartPageCaller): boolean {
  if (caller.isSystemPrincipal) return true;
  let url: URL;
  try {
    url = new URL(caller.url);
  } catch {
    return false;
  }
  switch (url.protocol) {
    case "about:":
      return START_ABOUT_PAGES.has(url.pathname);
    case "chrome:":
      return url.host === "noraneko-newtab";
    case "http:":
      return caller.devLoaderAllowed &&
        LOOPBACK_HOSTS.has(url.hostname) &&
        url.port !== "" &&
        url.port === caller.devNewtabPort;
    default:
      return false;
  }
}
