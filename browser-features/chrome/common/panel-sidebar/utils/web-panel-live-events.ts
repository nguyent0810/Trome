/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tells the sidebar when a web panel's live state (loaded, title, unread
 * count) may have changed, so the rail reads it then instead of polling.
 *
 * Gecko fires "pagetitlechanged" on a content browser whenever its page's
 * title changes, hidden or not. It bubbles only inside the embedded
 * browser.xhtml, so the embedded window re-dispatches it on its host
 * `<browser>` in the sidebar, where it bubbles up to the main document.
 */

/** Bubbles from a panel host (or the main document) when a panel changed. */
export const PANEL_LIVE_STATE_EVENT = "FloorpWebPanelLiveStateChange";

/** Announce a change from the sidebar side (a panel unloaded, ...). */
export function announcePanelLiveStateChange(doc: Document): void {
  const view = doc.defaultView;
  if (view) doc.dispatchEvent(new view.Event(PANEL_LIVE_STATE_EVENT));
}

/**
 * Embedded window side: forward title changes of its page to the host, and
 * announce once now (the panel just loaded). Returns a disposer.
 */
export function forwardPanelLiveStateEvents(
  win: Window,
  host: Element | null,
): () => void {
  if (!host) return () => {};
  const announce = () => {
    const hostWindow = host.ownerDocument?.defaultView;
    if (!hostWindow || !host.isConnected) return;
    host.dispatchEvent(
      new hostWindow.Event(PANEL_LIVE_STATE_EVENT, { bubbles: true }),
    );
  };
  win.addEventListener("pagetitlechanged", announce, true);
  announce();
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    win.removeEventListener("pagetitlechanged", announce, true);
  };
  win.addEventListener("unload", dispose, { once: true });
  return dispose;
}
