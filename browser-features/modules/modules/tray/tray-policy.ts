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
