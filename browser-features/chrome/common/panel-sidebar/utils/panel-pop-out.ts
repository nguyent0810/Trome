/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * "Pop out into a floating window" ("Tách ra cửa sổ nổi"): a chat app from
 * the rail in a small always-on-top window, to keep chatting over a film or
 * a full-screen document.
 *
 * The app opens as a tab of this window, in the panel's container, so its
 * logins come along, at the page the panel shows (the open conversation).
 * The tab then moves out:
 *
 * - into Gecko's Mini Window (Firefox 160+, `browser.mini-window.enabled`):
 *   always on top, a toolbar that hides itself, "put back" returns the app
 *   as an ordinary tab, close ends it;
 * - else into a small window of its own, always on top where the platform
 *   allows it.
 *
 * The panel itself unloads, so the app runs once: no doubled notifications
 * or sounds, no second copy in memory. A kept app ("keep running") loads in
 * the sidebar again once its floating window is closed, unless the user put
 * it back as a tab.
 *
 * Nothing of this runs, and nothing is imported, until the command is used.
 */

import type { Panel, PanelPopOutResult } from "./type.ts";
import { applyWebPanelUserAgent } from "./web-panel-user-agent.ts";

/** Chat apps are tall: a phone-like window, sized from the panel. */
export const POP_OUT_MIN_WIDTH = 360;
export const POP_OUT_MAX_WIDTH = 560;
export const POP_OUT_HEIGHT = 680;
/** Margin kept from the top of the screen. */
const SCREEN_MARGIN = 40;

/** Where Gecko's Mini Window code lives in runtime 160+. */
const MINI_WINDOW_MANAGER_URL =
  "moz-src:///browser/components/miniwindow/MiniWindowManager.sys.mjs";
const MINI_WINDOW_UTILS_URL =
  "moz-src:///browser/components/miniwindow/MiniWindowUtils.sys.mjs";
const MINI_WINDOW_PREF = "browser.mini-window.enabled";

/**
 * The address to pop out: the page the panel shows when it is a web page
 * (the conversation open in it), else the panel's own address.
 */
export function popOutUrl(
  panelUrl: string,
  currentUrl: string | null | undefined,
): string {
  if (currentUrl && /^https?:\/\//i.test(currentUrl)) {
    return currentUrl;
  }
  return panelUrl;
}

/** Window size for a panel `panelWidth` wide on a screen `availHeight` high. */
export function popOutSize(
  panelWidth: number,
  availHeight: number,
): { width: number; height: number } {
  const width = Number.isFinite(panelWidth) && panelWidth > 0
    ? Math.min(POP_OUT_MAX_WIDTH, Math.max(POP_OUT_MIN_WIDTH, panelWidth))
    : POP_OUT_MIN_WIDTH;
  const room = Number.isFinite(availHeight) && availHeight > 0
    ? availHeight - SCREEN_MARGIN
    : POP_OUT_HEIGHT;
  return {
    width: Math.round(width),
    height: Math.round(Math.max(320, Math.min(POP_OUT_HEIGHT, room))),
  };
}

/** Bottom-right corner of the screen area, where Mini Window opens too. */
export function popOutPosition(
  size: { width: number; height: number },
  screen: {
    availLeft: number;
    availTop: number;
    availWidth: number;
    availHeight: number;
  },
): { left: number; top: number } {
  return {
    left: Math.round(screen.availLeft + screen.availWidth - size.width),
    top: Math.round(
      Math.max(
        screen.availTop,
        screen.availTop + screen.availHeight - size.height,
      ),
    ),
  };
}

type PopOutTab = XULElement & {
  linkedBrowser: XULElement & {
    browsingContext?: { customUserAgent: string } | null;
    permanentKey?: object;
    loadURI(uri: nsIURI, options: { triggeringPrincipal: nsIPrincipal }): void;
  };
  closing?: boolean;
};

type PopOutTabBrowser = {
  tabs: PopOutTab[];
  addTab(
    url: string,
    options: {
      userContextId: number;
      triggeringPrincipal: nsIPrincipal;
      inBackground: boolean;
      skipAnimation: boolean;
    },
  ): PopOutTab;
  removeTab(tab: PopOutTab, options?: { animate?: boolean }): void;
  replaceTabWithWindow(
    tab: PopOutTab,
    features: Record<string, string | number | boolean>,
  ): Window | null;
};

type PopOutWindow = Window & { gBrowser: PopOutTabBrowser };

type MiniWindowLike = { miniWin?: Window | null };
type MiniWindowManagerLike = {
  popTab(tab: PopOutTab, entryPoint: string): Promise<MiniWindowLike | null>;
  windowsToAvoid?(win: Window): Window[];
};
type MiniWindowUtilsLike = {
  repositionToAvoid?(
    win: Window,
    avoid: Window[],
  ): { left: number; top: number } | null;
};

function miniWindowModules(): {
  manager: MiniWindowManagerLike;
  utils: MiniWindowUtilsLike | null;
} | null {
  if (!Services.prefs.getBoolPref(MINI_WINDOW_PREF, false)) return null;
  try {
    const { MiniWindowManager } = ChromeUtils.importESModule(
      MINI_WINDOW_MANAGER_URL,
    ) as { MiniWindowManager: MiniWindowManagerLike };
    let utils: MiniWindowUtilsLike | null = null;
    try {
      utils = (ChromeUtils.importESModule(MINI_WINDOW_UTILS_URL) as {
        MiniWindowUtils: MiniWindowUtilsLike;
      }).MiniWindowUtils;
    } catch {
      // Placement only: the window still opens.
    }
    return { manager: MiniWindowManager, utils };
  } catch {
    return null;
  }
}

/** Open `panel` as a background tab of `win`, in its container. */
function openPanelTab(
  win: PopOutWindow,
  panel: Panel,
  url: string,
): PopOutTab {
  const userContextId = panel.userContextId ?? 0;
  const triggeringPrincipal = Services.scriptSecurityManager
    .getSystemPrincipal();
  const tab = win.gBrowser.addTab("about:blank", {
    userContextId,
    triggeringPrincipal,
    inBackground: true,
    skipAnimation: true,
  });
  const browser = tab.linkedBrowser;
  // A panel set to the mobile site stays on it. Before the first load; a
  // process switch may bring a new browsing context, so again after one.
  if (panel.userAgent) {
    applyWebPanelUserAgent(browser, true);
    browser.addEventListener(
      "XULFrameLoaderCreated",
      () => applyWebPanelUserAgent(browser, true),
    );
  }
  browser.loadURI(Services.io.newURI(url), { triggeringPrincipal });
  return tab;
}

/** Size the window like a phone, bottom right, clear of other floaters. */
function placeWindow(
  floating: Window,
  panel: Panel,
  modules: ReturnType<typeof miniWindowModules>,
): void {
  const size = popOutSize(panel.width, floating.screen.availHeight);
  floating.resizeTo(size.width, size.height);
  const position = popOutPosition(size, floating.screen);
  floating.moveTo(position.left, position.top);
  const avoid = modules?.manager.windowsToAvoid?.(floating) ?? [];
  const moved = modules?.utils?.repositionToAvoid?.(floating, avoid);
  if (moved) floating.moveTo(moved.left, moved.top);
}

/**
 * Whether the popped tab is open in a browser window. A tab moved between
 * windows keeps its browser's permanentKey (session store relies on it).
 */
function isTabOpenSomewhere(
  permanentKey: object | undefined,
  match?: { prePath: string; userContextId: number },
): boolean {
  if (permanentKey === undefined && !match) return false;
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    const tabs = (win as unknown as Partial<PopOutWindow>).gBrowser?.tabs ?? [];
    for (const tab of tabs) {
      if (tab.closing) continue;
      if (
        permanentKey !== undefined &&
        tab.linkedBrowser?.permanentKey === permanentKey
      ) return true;
      // Fallback: the same app in the same container is open as a tab.
      const spec = (tab.linkedBrowser as { currentURI?: nsIURI }).currentURI
        ?.prePath;
      if (
        match && spec === match.prePath &&
        Number(tab.getAttribute("usercontextid") || 0) === match.userContextId
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Resolves once `win` finished its startup, or after `timeoutMs`. */
function delayedStartup(win: Window, timeoutMs = 10_000): Promise<void> {
  const topic = "browser-delayed-startup-finished";
  return new Promise((resolve) => {
    const observer = {
      observe(subject: unknown) {
        if (subject !== win) return;
        done();
      },
    };
    const timer = setTimeout(() => done(), timeoutMs);
    function done() {
      clearTimeout(timer);
      try {
        Services.obs.removeObserver(observer, topic);
      } catch {
        // Already removed.
      }
      resolve();
    }
    Services.obs.addObserver(observer, topic);
  });
}

export interface PopOutHost {
  /** The browser window the rail belongs to. */
  window: PopOutWindow;
  /** The panel's page address, if it is loaded. */
  currentUrl(panelId: string): string | null;
  /** Unload the panel's page (it runs in the floating window now). */
  unloadPanel(panelId: string): void;
  /** Load a kept panel back in the sidebar, out of view. */
  reloadPanel(panelId: string): void;
}

/**
 * Pop `panel` out into a floating window. Resolves to what was opened, or
 * null when it is not a web app or no window could be opened (the panel is
 * left as it was).
 */
export async function popOutPanel(
  panel: Panel,
  host: PopOutHost,
): Promise<PanelPopOutResult | null> {
  if (panel.type !== "web" || !panel.url) return null;
  const win = host.window;
  const url = popOutUrl(panel.url, host.currentUrl(panel.id));
  const tab = openPanelTab(win, panel, url);
  const permanentKey = tab.linkedBrowser.permanentKey;

  const modules = miniWindowModules();
  let result: PanelPopOutResult | null = null;
  if (modules) {
    try {
      const mini = await modules.manager.popTab(tab, "tab_context_menu");
      if (mini?.miniWin) result = { kind: "mini-window", window: mini.miniWin };
    } catch (error) {
      console.error("[PanelPopOut] Mini Window failed:", error);
    }
  }
  if (!result && !tab.closing && tab.isConnected) {
    const size = popOutSize(panel.width, win.screen.availHeight);
    const position = popOutPosition(size, win.screen);
    const floating = win.gBrowser.replaceTabWithWindow(tab, {
      alwaysontop: 1,
      outerWidth: size.width,
      outerHeight: size.height,
      screenX: position.left,
      screenY: position.top,
    });
    if (floating) {
      // Its listeners go on the real browser window, not the initial blank.
      await delayedStartup(floating);
      result = { kind: "popup", window: floating };
    }
  }
  if (!result) {
    if (tab.isConnected && !tab.closing) {
      win.gBrowser.removeTab(tab, { animate: false });
    }
    return null;
  }

  const floating = result.window;
  if (result.kind === "mini-window") {
    try {
      placeWindow(floating, panel, modules);
    } catch (error) {
      console.error("[PanelPopOut] Could not place the window:", error);
    }
  }
  host.unloadPanel(panel.id);
  if (panel.keepAlive === true) {
    floating.addEventListener("unload", () => {
      // "Put back" adopts the tab into the main window before the floating
      // window closes; give that a moment, then reload only if it is gone.
      win.setTimeout(() => {
        if (
          !win.closed && !isTabOpenSomewhere(permanentKey, {
            prePath: Services.io.newURI(url).prePath,
            userContextId: panel.userContextId ?? 0,
          })
        ) {
          host.reloadPanel(panel.id);
        }
      }, 500);
    }, { once: true });
  }
  return result;
}
