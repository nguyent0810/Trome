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
 *
 * The page's process priority follows as well. Gecko keeps a content process
 * in the foreground while any of its pages is active or carries a priority
 * hint; a container panel's tab switcher raises the hint once and nothing
 * lowers it, so a hidden panel stayed at normal OS priority where a
 * background tab drops to idle. Lowering the hint only delays its work when
 * the machine is busy: sockets, timers and notifications go on.
 */

/** "false" on a panel host that is out of view; absent or "true" otherwise. */
export const PANEL_ACTIVE_ATTR = "floorp-panel-active";

type ActivityBrowser = {
  docShellIsActive: boolean;
  frameLoader?: { remoteTab?: { priorityHint: boolean } | null } | null;
};

/**
 * Tabbrowser events after which it may have set its page active, and the
 * one that gives the page a new process (whose hint starts over).
 */
const SWITCH_EVENTS = [
  "TabSwitchDone",
  "TabSelect",
  "XULFrameLoaderCreated",
] as const;

/** Set a page active or not, with its process priority hint to match. */
export function applyPanelActivity(
  browser: ActivityBrowser,
  active: boolean,
): void {
  if (browser.docShellIsActive !== active) {
    browser.docShellIsActive = active;
  }
  // A page that is not remote has no process of its own to reprioritize.
  const remoteTab = browser.frameLoader?.remoteTab;
  if (remoteTab && remoteTab.priorityHint !== active) {
    remoteTab.priorityHint = active;
  }
}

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
  const apply = () => applyPanelActivity(browser, hostWantsActive(host));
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
