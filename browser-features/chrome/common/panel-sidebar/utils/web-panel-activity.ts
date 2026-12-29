/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Background mode for web panels out of view.
 *
 * Each web panel is a browser.xhtml embedded in the sidebar, whose own
 * tabbrowser keeps its page active as if it were the selected tab of a
 * visible window. The sidebar marks the outer `<browser>` host with
 * PANEL_ACTIVE_ATTR; the embedded window follows the mark and sets its
 * content browser active or not, like a background tab: scripts, sockets and
 * notifications go on, `document.hidden` turns true, painting stops and
 * timers slow down.
 */

/** "false" on a panel host that is out of view; absent or "true" otherwise. */
export const PANEL_ACTIVE_ATTR = "floorp-panel-active";

type ActivityBrowser = { docShellIsActive: boolean };

/** Tabbrowser events after which it may have set its page active. */
const SWITCH_EVENTS = ["TabSwitchDone", "TabSelect"] as const;

/** Mark a panel host in view or not (sidebar side). */
export function markPanelHostActive(host: Element, active: boolean): void {
  const value = active ? "true" : "false";
  if (host.getAttribute(PANEL_ACTIVE_ATTR) !== value) {
    host.setAttribute(PANEL_ACTIVE_ATTR, value);
  }
}

/** Whether a host mark asks for an active page; unmarked hosts are active. */
export function hostWantsActive(host: Element | null): boolean {
  return host?.getAttribute(PANEL_ACTIVE_ATTR) !== "false";
}

/**
 * Keep `browser` as active as the host mark says (embedded window side).
 * The embedded tabbrowser sets its page active again when its own document
 * becomes visible, and when a tab switch completes (a container panel
 * replaces its first tab, so its async tab switcher runs once at startup).
 * The mark is applied again after both, so it has the last word.
 * Returns a disposer.
 */
export function followPanelHostActivity(
  win: Window,
  host: Element | null,
  browser: ActivityBrowser,
): () => void {
  if (!host) return () => {};
  const apply = () => {
    const wanted = hostWantsActive(host);
    if (browser.docShellIsActive !== wanted) {
      browser.docShellIsActive = wanted;
    }
  };
  const observer = new win.MutationObserver(apply);
  observer.observe(host, {
    attributes: true,
    attributeFilter: [PANEL_ACTIVE_ATTR],
  });
  win.document.addEventListener("visibilitychange", apply);
  for (const type of SWITCH_EVENTS) win.addEventListener(type, apply, true);
  apply();
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    win.document.removeEventListener("visibilitychange", apply);
    for (const type of SWITCH_EVENTS) {
      win.removeEventListener(type, apply, true);
    }
  };
  win.addEventListener("unload", dispose, { once: true });
  return dispose;
}
