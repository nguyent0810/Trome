/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/** Types of the `/trome` namespace of the local OS server. */

/** One sidebar web app, as `GET /trome/apps` returns it. */
export interface TromeApp {
  id: string;
  title: string;
  url: string;
  /** Container name, "" without one. */
  container: string;
  loaded: boolean;
  keepAlive: boolean;
  muted: boolean;
  /** When the mute ends (epoch ms); null until unmuted, or not muted. */
  mutedUntil: number | null;
  /** Raw counts: focus mode does not hide them here. */
  unreadCount: number;
  unreadDot: boolean;
  poppedOut: boolean;
  sleeping: boolean;
  /** Shown in the sidebar now (in the user's most recent window). */
  selected: boolean;
  /** Held awake for an attached OS API instance. */
  held: boolean;
}

export type TromeMuteUntil = "hour" | "morning" | "forever" | "off";

/** `GET /trome/status`. */
export interface TromeStatus {
  version: string;
  buildId: string;
  osApi: { port: number };
  chromeEval: boolean;
  overlay: boolean;
  claudeWindow: { windowId?: string };
  /** Whether a browser window with the sidebar app bar is open. */
  appBar: boolean;
}

/** What the rail publishes on a browser window (panel-rail-api.ts). */
export interface RailEntryDetails {
  id: string;
  url: string;
  title: string;
  container: string;
  loaded: boolean;
  keepAlive: boolean;
  unreadCount: number;
  unreadDot: boolean;
  muted: boolean;
  mutedUntil: number | null;
  poppedOut: boolean;
  selected: boolean;
  held?: boolean;
}

export type RailWindow = Window & {
  floorpPanelSidebarSnapshot?: () => unknown[];
  floorpPanelSidebarAppDetails?: () => RailEntryDetails[];
  floorpPanelSidebarOpen?: (panelId: string) => boolean;
  floorpPanelSidebarOpenInbox?: () => void;
  floorpPanelSidebarJumpToLatestUnread?: () => boolean;
  floorpPanelSidebarToggleFocusMode?: () => void;
  floorpPanelSidebarStartFocus?: (minutes: number) => void;
  floorpPanelSidebarStopFocus?: () => void;
  floorpPanelSidebarIsFocusMode?: () => boolean;
  floorpPanelSidebarMuteApp?: (panelId: string, duration: string) => boolean;
  floorpPanelSidebarUnmuteApp?: (panelId: string) => boolean;
  floorpPanelSidebarAddAccount?: (panelId: string) => boolean;
  floorpPanelSidebarSleepAll?: () => number;
  floorpPanelSidebarSleepAllChats?: () => number;
  floorpPanelSidebarPopOut?: (panelId: string) => Promise<boolean>;
  floorpPanelSidebarContentBrowser?: (
    panelId: string,
  ) => XULBrowserElement | null;
  floorpPanelSidebarLoad?: (panelId: string) => boolean;
  floorpPanelSidebarSleep?: (panelId: string) => boolean;
  floorpPanelSidebarHold?: (panelId: string, on: boolean) => boolean;
  floorpPanelSidebarIsHeld?: (panelId: string) => boolean;
  /** The window that preloads kept chat apps (panel-sidebar/index.ts). */
  floorpPanelPreloadOwner?: boolean;
};

/** Options of `TabManagerServices.attachToBrowser` (agent A1's contract). */
export interface AttachOptions {
  overlay?: boolean;
  keepAlive?: boolean;
}

/** The part of TabManagerServices the `/trome` routes use. */
export interface TabAttacher {
  attachToBrowser?: (
    browser: XULBrowserElement,
    options?: AttachOptions,
  ) => string | Promise<string>;
}

/** Where the routes find windows, services and prefs; tests replace parts. */
export interface ChromeEvalOptions {
  /** Wrap the code in an async function: top-level `await`, `return`. */
  async?: boolean;
}

export interface TromeRouteDeps {
  /**
   * Ordinary browser windows with an app bar, the most recently used first:
   * never the Claude window, a pop-out window or a web panel's own window.
   */
  railWindows(): RailWindow[];
  claudeWindowId(): string | null;
  tabManager(): TabAttacher;
  boolPref(name: string, fallback: boolean): boolean;
  intPref(name: string, fallback: number): number;
  /** Runs privileged JavaScript; the route checks the pref first. */
  chromeEval(code: string, options?: ChromeEvalOptions): Promise<unknown>;
  /** How long `attach` waits for a sleeping app to load (ms). */
  attachLoadTimeoutMs: number;
}
