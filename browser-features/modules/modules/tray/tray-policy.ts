// SPDX-License-Identifier: MPL-2.0

/**
 * Whether closing a window should hide it instead. Only the last ordinary
 * window (not private, not a popup, not a web app window) hides: it carries
 * the chat panels, and closing it would end Trome. Private windows always
 * close, so closing one still ends its session.
 */
export function shouldHideOnClose(
  closeToTray: boolean,
  closingOrdinary: boolean,
  otherOrdinary: boolean,
): boolean {
  return closeToTray && closingOrdinary && !otherOrdinary;
}

/** What Firefox passes to closeWindow() when the last tab closes. */
export const LAST_TAB_CLOSE_SOURCE = "close-last-tab";

/**
 * Whether a closeWindow() call hides the window instead. Closing the last
 * tab (browser.tabs.closeWindowWithLastTab) closes the window through
 * closeWindow(), past the close command and the close event, so it is
 * caught there: hidden when closing the window would hide it.
 */
export function hidesForLastTab(
  source: string | undefined,
  close: boolean,
  wouldHide: boolean,
): boolean {
  return source === LAST_TAB_CLOSE_SOURCE && close && wouldHide;
}

/**
 * Whether a window hidden for its last tab already shows a fresh tab: one
 * tab, on a new-tab page, with no history (Firefox opens one when it closes
 * the last tab the slow way). Otherwise the closed page is still there, and
 * a fresh tab replaces it, so the window comes back on a new tab.
 */
export function showsFreshTab(
  visibleTabs: readonly { url: string; canGoBack: boolean }[],
  newTabUrls: readonly string[],
): boolean {
  if (visibleTabs.length !== 1) return false;
  const [tab] = visibleTabs;
  return !tab.canGoBack && newTabUrls.includes(tab.url);
}

/**
 * Whether a second launch only has to bring the hidden window back. A launch
 * with arguments (a link, a file, a flag) still has to be handled normally.
 */
export function launchOnlyRestores(
  hiddenWindow: boolean,
  isRemoteLaunch: boolean,
  argumentCount: number,
): boolean {
  return hiddenWindow && isRemoteLaunch && argumentCount === 0;
}

/**
 * Whether the icon stays after a window closes. The icon's own window would
 * keep Trome running, so it goes with the last browser window; a hidden one
 * still counts as open.
 */
export function iconOutlivesClose(
  closedBrowserWindow: boolean,
  otherBrowserWindowOpen: boolean,
): boolean {
  return !closedBrowserWindow || otherBrowserWindowOpen;
}
