/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Keep one page running as if it were on screen while its window is
 * minimized, covered or in the background.
 *
 * Per browser, never a global pref: `docShellIsActive = true` makes the page
 * `visible` with normal timers, and `remoteTab.priorityHint = true` keeps its
 * content process out of IDLE priority and EcoQoS (measured in
 * TROME-MINIMIZE-RESEARCH.md §3). rAF and IntersectionObserver still stop
 * while the window is minimized: nothing is painted.
 *
 * Tabbrowser turns the docshell off again whenever the window is hidden or
 * shown and when tabs switch, so the setting is re-applied on those events.
 * The marker attribute also tells Trome's tab sleeper to leave the tab
 * alone (it never sleeps a tab whose docshell is active).
 */

import { ownerWindow } from "./OwnerWindow.sys.mts";

const { setTimeout } = ChromeUtils.importESModule(
  "resource://gre/modules/Timer.sys.mjs",
);

export const KEEP_ALIVE_ATTR = "trome-keep-alive";

type KeepAliveBrowser = XULBrowserElement & {
  docShellIsActive: boolean;
  frameLoader?: { remoteTab?: { priorityHint: boolean } | null } | null;
};

type TabbrowserLike = {
  selectedBrowser?: Element;
  tabContainer?: EventTarget;
};

/** Window events after which tabbrowser may have reset the docshell. */
const WINDOW_EVENTS = ["sizemodechange", "activate", "deactivate"];
const DOCUMENT_EVENTS = ["visibilitychange"];
const TAB_EVENTS = ["TabSelect", "TabSwitchDone", "TabRemotenessChange"];

/** Tabbrowser's switcher may turn a background docshell off a bit later. */
const SETTLE_DELAYS_MS = [0, 400];

function setActive(browser: KeepAliveBrowser, active: boolean): void {
  try {
    browser.docShellIsActive = active;
  } catch {
    // A browser between process swaps has no docshell for a moment.
  }
  try {
    const remoteTab = browser.frameLoader?.remoteTab;
    if (remoteTab) remoteTab.priorityHint = active;
  } catch {
    // Non-remote browsers have no remoteTab.
  }
}

class KeepAliveManager {
  private watched = new WeakSet<Window>();

  isEnabled(browser: Element | null | undefined): boolean {
    return !!browser?.hasAttribute(KEEP_ALIVE_ATTR);
  }

  enable(browser: XULBrowserElement): void {
    browser.setAttribute(KEEP_ALIVE_ATTR, "true");
    setActive(browser as KeepAliveBrowser, true);
    const win = ownerWindow(browser);
    if (win) this.watch(win);
  }

  /** Back to what tabbrowser would have chosen. */
  disable(browser: XULBrowserElement): void {
    if (!this.isEnabled(browser)) return;
    browser.removeAttribute(KEEP_ALIVE_ATTR);
    const win = ownerWindow(browser) as
      | (Window & {
        gBrowser?: TabbrowserLike;
      })
      | null;
    const shown = !!win && !win.document.hidden &&
      (win.gBrowser?.selectedBrowser ?? browser) === browser;
    setActive(browser as KeepAliveBrowser, shown);
  }

  /** Re-apply to every kept-alive browser of `win`. */
  reapply(win: Window): void {
    if (win.closed) return;
    for (const el of win.document.querySelectorAll(`[${KEEP_ALIVE_ATTR}]`)) {
      if ((el as Element).localName === "browser") {
        setActive(el as KeepAliveBrowser, true);
      }
    }
  }

  private schedule = (win: Window) => {
    for (const delay of SETTLE_DELAYS_MS) {
      setTimeout(() => this.reapply(win), delay);
    }
  };

  private watch(win: Window): void {
    if (this.watched.has(win)) return;
    this.watched.add(win);
    const onEvent = () => {
      this.reapply(win);
      this.schedule(win);
    };
    for (const type of WINDOW_EVENTS) win.addEventListener(type, onEvent);
    for (const type of DOCUMENT_EVENTS) {
      win.document.addEventListener(type, onEvent);
    }
    const tabContainer = (win as Window & { gBrowser?: TabbrowserLike })
      .gBrowser?.tabContainer;
    if (tabContainer) {
      for (const type of TAB_EVENTS) {
        tabContainer.addEventListener(type, onEvent);
      }
    }
  }
}

export const KeepAlive = new KeepAliveManager();
