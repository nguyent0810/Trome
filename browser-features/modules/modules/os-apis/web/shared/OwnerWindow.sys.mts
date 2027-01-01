/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The window an element lives in.
 *
 * Gecko renamed the chrome-only `Node.ownerGlobal` to `documentGlobal`; on
 * the current runtime `ownerGlobal` is undefined, which silently broke
 * every `browser.ownerGlobal` lookup (closeTab never closed the tab, focus
 * and dialog handling found no window). Read the new name, then the old
 * one, then the document's view.
 */
export function ownerWindow(el: Element | null | undefined): Window | null {
  if (!el) return null;
  const node = el as Element & {
    documentGlobal?: Window | null;
    ownerGlobal?: Window | null;
  };
  return node.documentGlobal ?? node.ownerGlobal ??
    el.ownerDocument?.defaultView ?? null;
}
