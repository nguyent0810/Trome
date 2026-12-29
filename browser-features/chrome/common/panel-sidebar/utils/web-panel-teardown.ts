/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Teardown of an embedded web panel window (browser.xhtml in the sidebar).
 *
 * Unloading a panel removes its host `<browser>`; Gecko then tears the
 * nested document down without the "window closed" path a real browser
 * window takes. Two browser-wide holders kept every unloaded panel window
 * alive (about 10 MB each, found with GC/CC logs):
 *
 * - the urlbar registers TabSelect/TabClose and a tabs progress listener on
 *   `browsingContext.topChromeWindow`, which for a nested window is the main
 *   window, and removes them only in `disconnectedCallback`;
 * - the WebExtensions tab tracker (ext-browser.js) maps tab ids to the
 *   panel's `<tab>` once an extension sees its requests, and forgets tabs
 *   only on TabClose or when a tracked top-level window closes.
 *
 * Both are released here as if the window had closed. Each step is best
 * effort: a failure must not keep the rest of the teardown from running.
 */

export type TabTrackerLike = {
  /** Tabs that have an id (a WeakMap in ext-browser.js). */
  _tabs?: { has(tab: Element): boolean };
  emitRemoved?: (tab: Element, isWindowClosing: boolean) => void;
};

type ApiManagerLike = { global?: { tabTracker?: TabTrackerLike } };

/** The WebExtensions tab tracker, only if extensions already loaded it. */
function loadedTabTracker(): TabTrackerLike | null {
  try {
    const { ExtensionParent } = ChromeUtils.importESModule(
      "resource://gre/modules/ExtensionParent.sys.mjs",
    ) as { ExtensionParent: { apiManager?: ApiManagerLike } };
    return ExtensionParent.apiManager?.global?.tabTracker ?? null;
  } catch {
    return null;
  }
}

/** Release what browser-wide services hold of `win`; call on its unload. */
export function releaseWebPanelWindow(
  win: Window,
  tabTracker: () => TabTrackerLike | null = loadedTabTracker,
): void {
  const steps: Array<() => void> = [
    // Disconnecting the urlbar removes its listeners from the main window.
    () => win.document.getElementById("urlbar")?.remove(),
    // What ext-browser.js does for a closing window, limited to tabs that
    // already have an id (emitRemoved would assign one otherwise).
    () => {
      const tracker = tabTracker();
      const tabs = (win as Window & { gBrowser?: { tabs?: Element[] } })
        .gBrowser?.tabs ?? [];
      for (const tab of tabs) {
        if (tracker?._tabs?.has(tab)) tracker.emitRemoved?.(tab, true);
      }
    },
  ];
  for (const step of steps) {
    try {
      step();
    } catch (error) {
      console.error("[WebPanelTeardown]", error);
    }
  }
}
