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
 * into Gecko's Mini Window (Firefox 160+, `browser.mini-window.enabled`):
 * always on top, a toolbar that hides itself, "put back" returns the app as
 * an ordinary tab. Without Mini Window the command is not offered.
 *
 * The app runs once. Every window unloads its sidebar copy, and while the
 * floating window is open no sidebar loads it again (see popped-out.ts).
 * Closing the floating window, with its button, Alt+F4 or the taskbar,
 * ends the app there; a kept app ("keep running") then loads back in the
 * sidebar. Only "put back" keeps it, as a tab. When the main window closes
 * or the browser quits, the floating app is closed instead of being handed
 * back as a tab, so the session never saves a second copy.
 *
 * Nothing of this runs, and nothing is imported, until the command is used.
 */

import { createEffect, createRoot, on, untrack } from "solid-js";
import { panelSidebarData } from "../data/data.ts";
import { isPanelQuiet } from "./focus-mode-state.ts";
import type { Panel, PanelPopOutResult } from "./type.ts";
import { applyWebPanelUserAgent } from "./web-panel-user-agent.ts";
import {
  canPopOut,
  POPPED_IN_TOPIC,
  POPPED_KEEP_ATTR,
  POPPED_OUT_TOPIC,
  POPPED_PANEL_ATTR,
  poppedOutWindow,
} from "./popped-out.ts";
import {
  dropNewTabPreloads,
  type PreloadWindow,
} from "./web-panel-lean-window.ts";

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
    audioMuted?: boolean;
    loadURI(uri: nsIURI, options: { triggeringPrincipal: nsIPrincipal }): void;
    reload?(): void;
  };
  closing?: boolean;
  toggleMuteAudio?(): void;
};

type PopOutTabBrowser = {
  tabs: PopOutTab[];
  tabContainer?: EventTarget;
  addTab(
    url: string,
    options: {
      userContextId: number;
      triggeringPrincipal: nsIPrincipal;
      inBackground: boolean;
      skipAnimation: boolean;
    },
  ): PopOutTab;
  removeTab(
    tab: PopOutTab,
    options?: {
      animate?: boolean;
      skipPermitUnload?: boolean;
      skipSessionStore?: boolean;
    },
  ): void;
  adoptTab(tab: PopOutTab, options: { selectTab?: boolean }): PopOutTab | null;
};

type PopOutWindow = Window & { gBrowser: PopOutTabBrowser };

type MiniWindowLike = { miniWin?: Window | null; close(method?: string): void };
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

export type MiniWindowModules = {
  manager: MiniWindowManagerLike;
  utils: MiniWindowUtilsLike | null;
};

function miniWindowModules(): MiniWindowModules | null {
  if (!canPopOut()) return null;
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
  // A panel set to the mobile site stays on it, from the first load on.
  if (panel.userAgent) applyWebPanelUserAgent(tab.linkedBrowser, true);
  tab.linkedBrowser.loadURI(Services.io.newURI(url), { triggeringPrincipal });
  return tab;
}

/**
 * One step of a floating app following its quiet state (focus mode, "mute
 * this app"): whether to flip its mute, and whether the app's silence is
 * then what keeps it muted. A mute the user set is never lifted, and one
 * they lift by hand stays lifted until the app is silenced again.
 */
export function followQuiet(
  quiet: boolean,
  muted: boolean,
  mutedByApp: boolean,
): { toggle: boolean; mutedByApp: boolean } {
  if (quiet) {
    return muted ? { toggle: false, mutedByApp } : {
      toggle: true,
      mutedByApp: true,
    };
  }
  return { toggle: mutedByApp && muted, mutedByApp: false };
}

/** The tab holding the popped app in `win`, or null. */
function tabWithKey(
  win: Window,
  permanentKey: object | undefined,
): PopOutTab | null {
  if (permanentKey === undefined) return null;
  const gBrowser = (win as unknown as Partial<PopOutWindow>).gBrowser;
  return gBrowser?.tabs.find((tab) =>
    !tab.closing && tab.linkedBrowser?.permanentKey === permanentKey
  ) ?? null;
}

/**
 * While it floats, the app keeps following the rail's settings for it: its
 * quiet state (mute) and the mobile site. Put back as a tab, it is handed
 * back unmuted if only the app's silence had muted it.
 */
function followPanelSettings(
  floating: Window,
  panelId: string,
  permanentKey: object | undefined,
): void {
  let mutedByApp = false;
  const tab = () => tabWithKey(floating, permanentKey);
  const dispose = createRoot((dispose) => {
    createEffect(() => {
      const quiet = isPanelQuiet(panelId);
      untrack(() => {
        const current = tab();
        if (!current?.toggleMuteAudio) return;
        const step = followQuiet(
          quiet,
          current.linkedBrowser.audioMuted === true,
          mutedByApp,
        );
        if (step.toggle) current.toggleMuteAudio();
        mutedByApp = step.mutedByApp;
      });
    });
    createEffect(on(
      () =>
        panelSidebarData().find((panel) => panel.id === panelId)?.userAgent ===
          true,
      (mobile) => {
        const browser = tab()?.linkedBrowser;
        if (browser && applyWebPanelUserAgent(browser, mobile)) {
          browser.reload?.();
        }
      },
      { defer: true },
    ));
    return dispose;
  });
  const root = floating.document.documentElement;
  floating.addEventListener("unload", () => {
    dispose();
    if (!mutedByApp || root.getAttribute(POPPED_KEEP_ATTR) !== "tab") return;
    // Once Mini Window has handed the tab back.
    Services.tm.dispatchToMainThread(() => {
      for (const win of Services.wm.getEnumerator("navigator:browser")) {
        const returned = tabWithKey(win as unknown as Window, permanentKey);
        if (returned?.linkedBrowser.audioMuted) returned.toggleMuteAudio?.();
      }
    });
  }, { once: true });
}

/** Size the window like a phone, bottom right, clear of other floaters. */
function placeWindow(
  floating: Window,
  panel: Panel,
  modules: MiniWindowModules,
): void {
  const size = popOutSize(panel.width, floating.screen.availHeight);
  floating.resizeTo(size.width, size.height);
  const position = popOutPosition(size, floating.screen);
  floating.moveTo(position.left, position.top);
  const avoid = modules.manager.windowsToAvoid?.(floating) ?? [];
  const moved = modules.utils?.repositionToAvoid?.(floating, avoid);
  if (moved) floating.moveTo(moved.left, moved.top);
}

/** Close every tab that holds the popped app, without saving it anywhere. */
function closePoppedTabs(permanentKey: object | undefined): void {
  if (permanentKey === undefined) return;
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    const gBrowser = (win as unknown as Partial<PopOutWindow>).gBrowser;
    for (const tab of [...(gBrowser?.tabs ?? [])]) {
      if (!tab.closing && tab.linkedBrowser?.permanentKey === permanentKey) {
        gBrowser!.removeTab(tab, {
          animate: false,
          skipPermitUnload: true,
          skipSessionStore: true,
        });
      }
    }
  }
}

export interface PopOutHost {
  /** The browser window the rail belongs to. */
  window: PopOutWindow;
  /** The panel's page address, if it is loaded. */
  currentUrl(panelId: string): string | null;
  /** Gecko's Mini Window; replaceable for tests. */
  miniWindow?: () => MiniWindowModules | null;
}

/** Every window loads back the kept copy it dropped for `panelId`. */
function notifyPoppedIn(panelId: string): void {
  Services.obs.notifyObservers(
    null as unknown as nsISupports,
    POPPED_IN_TOPIC,
    panelId,
  );
}

/** Panels this window is popping out right now (one click, one window). */
const popping = new Set<string>();

/**
 * Pop `panel` out into a floating window. When it already is, focus that
 * window. Resolves to the floating window, or null when it is not a web
 * app or Mini Window is not available (the panel is left as it was).
 */
export async function popOutPanel(
  panel: Panel,
  host: PopOutHost,
): Promise<PanelPopOutResult | null> {
  if (panel.type !== "web" || !panel.url) return null;
  const existing = poppedOutWindow(panel.id);
  if (existing) {
    existing.focus();
    return { kind: "mini-window", window: existing };
  }
  if (popping.has(panel.id)) return null;
  const modules = (host.miniWindow ?? miniWindowModules)();
  if (!modules) return null;

  popping.add(panel.id);
  try {
    const win = host.window;
    const url = popOutUrl(panel.url, host.currentUrl(panel.id));
    // Every sidebar copy goes before the floating one starts.
    Services.obs.notifyObservers(
      null as unknown as nsISupports,
      POPPED_OUT_TOPIC,
      panel.id,
    );
    const tab = openPanelTab(win, panel, url);
    const permanentKey = tab.linkedBrowser.permanentKey;

    let mini: MiniWindowLike | null = null;
    try {
      mini = await modules.manager.popTab(tab, "tab_context_menu");
    } catch (error) {
      console.error("[PanelPopOut] Mini Window failed:", error);
    }
    const floating = mini?.miniWin;
    if (!mini || !floating || floating.closed) {
      closePoppedTabs(permanentKey);
      if (tab.isConnected && !tab.closing) {
        win.gBrowser.removeTab(tab, { animate: false });
      }
      notifyPoppedIn(panel.id);
      return null;
    }
    floating.document.documentElement.setAttribute(
      POPPED_PANEL_ATTR,
      panel.id,
    );
    const steps: Array<() => void> = [
      () => placeWindow(floating, panel, modules),
      () => dropNewTabPreloads(floating as PreloadWindow),
      () => openNewTabsInOrigin(floating as PopOutWindow, win),
      () => endWithWindow(floating, mini!, panel, host, permanentKey),
      () => followPanelSettings(floating, panel.id, permanentKey),
    ];
    for (const step of steps) {
      try {
        step();
      } catch (error) {
        console.error("[PanelPopOut]", error);
      }
    }
    return { kind: "mini-window", window: floating };
  } finally {
    popping.delete(panel.id);
  }
}

/**
 * The floating window shows one app. A link it opens in a new tab goes to
 * the main window instead of hiding the chat behind it.
 */
function openNewTabsInOrigin(floating: PopOutWindow, origin: PopOutWindow) {
  floating.gBrowser.tabContainer?.addEventListener("TabOpen", (event) => {
    const tab = event.target as PopOutTab;
    // Once the tabbrowser has finished opening it.
    floating.setTimeout(() => {
      if (origin.closed || floating.closed || tab.closing) return;
      if (origin.gBrowser.adoptTab(tab, { selectTab: true })) origin.focus();
    }, 0);
  });
}

/**
 * How the floating app ends.
 *
 * - "Put back" (Mini Window's own button) keeps it, as a tab of the main
 *   window: the panel stays asleep.
 * - Any other close (its close button, Alt+F4, the taskbar) ends it. Gecko
 *   hands the tab back to the main window on an OS close; that tab is
 *   closed, and a kept app loads back in the sidebar.
 * - When the main window closes or the browser quits, Gecko would hand the
 *   tab back before the session is saved, and the next start would run the
 *   app twice (tab and panel). The floating app is closed first instead:
 *   Mini Windows themselves are never restored.
 */
function endWithWindow(
  floating: Window,
  mini: MiniWindowLike,
  _panel: Panel,
  host: PopOutHost,
  permanentKey: object | undefined,
): void {
  const origin = host.window;
  let shuttingDown = false;
  const root = floating.document.documentElement;
  floating.document.getElementById("mini-window-restore-button")
    ?.addEventListener("command", () => {
      root.setAttribute(POPPED_KEEP_ATTR, "tab");
    }, true);

  const closeForShutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    // In case Gecko already handed it back.
    closePoppedTabs(permanentKey);
    try {
      mini.close("trome_shutdown");
    } catch (error) {
      console.error("[PanelPopOut]", error);
    }
  };
  // Observers run newest first: this one before Mini Window's, which was
  // added when its first window opened.
  const quitObserver = {
    observe: () => {
      root.setAttribute(POPPED_KEEP_ATTR, "quit");
      closeForShutdown();
    },
  };
  Services.obs.addObserver(quitObserver, "quit-application-granted");
  // Capture listeners on the target run before Mini Window's own.
  origin.addEventListener("SSWindowClosing", closeForShutdown, true);

  floating.addEventListener("unload", () => {
    Services.obs.removeObserver(quitObserver, "quit-application-granted");
    origin.removeEventListener("SSWindowClosing", closeForShutdown, true);
    if (shuttingDown || root.hasAttribute(POPPED_KEEP_ATTR)) return;
    // An OS close (Alt+F4): Mini Window's unload handler has handed the
    // tab back by now. The sidebars bring their kept copies back when the
    // window is gone (panelToRestoreOnClose).
    closePoppedTabs(permanentKey);
  }, { once: true });
}
