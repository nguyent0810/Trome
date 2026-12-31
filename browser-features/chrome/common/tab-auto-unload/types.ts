/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Settings for automatic tab unloading ("smart sleep").
 *
 * Background tabs sleep after an idle time set by the mode, sooner when
 * memory runs short. Tabs in use (audio, calls, Picture-in-Picture, typed
 * input, pinned, always-awake sites) never sleep.
 */
export interface TabAutoUnloadSettings {
  /** Whether automatic unloading is enabled. */
  enabled: boolean;
  /** How eagerly tabs sleep. */
  mode: SleepMode;
  /**
   * `custom` mode only: browser memory in MB that counts as short. 0 follows
   * the machine's RAM, which every other mode always does.
   */
  memoryThresholdMB: number;
  /** `custom` mode only: idle minutes before a tab may sleep. */
  minInactiveMinutes: number;
  /**
   * URL patterns whose tabs must never be unloaded. Matching tabs are marked
   * `undiscardable`, so Firefox's own low-memory unloader skips them too.
   */
  excludePatterns: string[];
}

/**
 * Shared state for the per-window feature instances.
 *
 * Every browser window instantiates the chrome component, so this lives in a
 * string pref on the default branch: shared by all windows in the process, but
 * never saved to the user's prefs. `lastRunAt` doubles as the cross-window
 * lock: a window claims it before doing any asynchronous work, and the other
 * windows bail at their own throttle check.
 */
export interface TabAutoUnloadStats {
  /** When memory was last read, in epoch milliseconds. */
  lastRunAt: number;
  /** That reading, so other windows reuse it instead of reading again. */
  lastResidentBytes: number;
  /** When a tab was last unloaded, in epoch milliseconds. */
  lastUnloadAt: number;
  /** How many tabs this feature has unloaded. */
  unloadCount: number;
}

export const TAB_AUTO_UNLOAD_PREF = "floorp.tabs.autoUnload";
export const TAB_AUTO_UNLOAD_STATS_PREF = "floorp.tabs.autoUnload.stats";

/** Pref written by the old Design page feature. */
export const LEGACY_TAB_SLEEP_EXCLUSION_PREF = "floorp.tabs.sleep.exclusion";

/** Shortens a "minute" for manual checks in a dev build. Unset normally. */
export const TAB_AUTO_UNLOAD_TEST_MINUTE_PREF =
  "floorp.tabs.autoUnload.testMinuteMs";

export const DEFAULT_SETTINGS: TabAutoUnloadSettings = {
  enabled: false,
  mode: "balanced",
  memoryThresholdMB: 0,
  minInactiveMinutes: 10,
  excludePatterns: [],
};

/** Numbers shipped before modes existed; see sanitizeSettings. */
export const LEGACY_DEFAULT_THRESHOLD_MB = 2048;
export const LEGACY_DEFAULT_INACTIVE_MINUTES = 10;

export const DEFAULT_STATS: TabAutoUnloadStats = {
  lastRunAt: 0,
  lastResidentBytes: -1,
  lastUnloadAt: 0,
  unloadCount: 0,
};

/** Floors shared with the settings page. */
export const MIN_MEMORY_THRESHOLD_MB = 0;
export const MIN_INACTIVE_MINUTES = 1;

/** How long one memory reading is reused across windows. */
export const MEMORY_READING_MAX_AGE_MS = 30_000;

export const BYTES_PER_MB = 1024 * 1024;

/**
 * How eagerly background tabs go to sleep.
 *
 * - `saver`: sleep after 10 idle minutes, sooner when memory runs low.
 * - `balanced`: sleep after 30 idle minutes, sooner when memory runs low.
 * - `performance`: only when memory runs low.
 * - `custom`: the pre-mode behavior kept for users who tuned the old
 *   threshold or idle time by hand: only when memory runs low, after the
 *   user's own idle time.
 */
export type SleepMode = "saver" | "balanced" | "performance" | "custom";

export const SLEEP_MODES: readonly SleepMode[] = [
  "saver",
  "balanced",
  "performance",
  "custom",
];

/** What the sleep decision needs to know about one tab, read off Gecko. */
export interface TabSleepState {
  /** Opaque identity the caller uses to map the answer back to its tab. */
  key: string;
  url: string;
  /** When the tab was last selected, in epoch milliseconds. */
  lastAccessed: number;
  /** The selected tab of its window. */
  selected: boolean;
  /** Being painted right now (split view, another window's tab). */
  visible: boolean;
  /** Part of a split view, so it is shown with the pane next to it. */
  inSplitView: boolean;
  pinned: boolean;
  soundPlaying: boolean;
  pictureInPicture: boolean;
  /** Camera, microphone, screen sharing or a peer connection is open. */
  usingWebRTC: boolean;
  /** The page holds typed form input or asks before unloading. */
  hasUnsavedInput: boolean;
  /** Still loading its document. */
  loading: boolean;
  privateBrowsing: boolean;
  /** Already asleep, or never loaded since the session was restored. */
  discarded: boolean;
  /** Marked undiscardable by something other than the always-awake list. */
  undiscardable: boolean;
  /**
   * The site is allowed to show desktop notifications (`desktop-notification`
   * granted), so the user expects to hear from it while it is in the
   * background, like Facebook or Zalo opened as a tab.
   */
  notificationsAllowed: boolean;
}

/** Why a tab stays awake. `null` from the decision means it may sleep. */
export type KeepAwakeReason =
  | "asleep"
  | "selected"
  | "visible"
  | "splitView"
  | "pinned"
  | "audio"
  | "pictureInPicture"
  | "webrtc"
  | "unsavedInput"
  | "loading"
  | "private"
  | "undiscardable"
  | "alwaysAwake"
  | "notifications"
  | "recentlyUsed";

/** The user's choices that shape the decision. */
export interface SleepPolicy {
  mode: SleepMode;
  /** Idle minutes before sleeping under memory pressure in `custom` mode. */
  customInactiveMinutes: number;
  /** URL patterns of sites that always stay awake. */
  alwaysAwake: string[];
  /**
   * Length of a "minute" in ms: 60000, except when the test pref
   * `floorp.tabs.autoUnload.testMinuteMs` shortens it for manual checks.
   */
  minuteMs: number;
}

/** One decision round. */
export interface SleepDecisionInput {
  tabs: TabSleepState[];
  now: number;
  policy: SleepPolicy;
  /** Whether the browser or the system is short on memory right now. */
  memoryPressure: boolean;
}

/** What tells the decision that memory is short. */
export interface MemoryPressureInput {
  /** Resident memory of the parent and content processes, or -1 unknown. */
  residentBytes: number;
  thresholdMB: number;
  /** When Gecko last broadcast `memory-pressure`, in epoch ms (0 never). */
  lastLowMemoryAt: number;
  now: number;
}

/** The parts of a Gecko `<tab>` the feature reads. */
export interface SleepableTab {
  undiscardable?: boolean;
  selected?: boolean;
  pinned?: boolean;
  pictureinpicture?: boolean;
  soundPlaying?: boolean;
  lastAccessed?: number;
  linkedPanel?: string;
  /** The split view wrapper the tab belongs to, if any. */
  splitview?: unknown;
  linkedBrowser?: {
    isConnected?: boolean;
    docShellIsActive?: boolean;
    currentURI?: { spec: string };
    /** The page's principal, the key of its site permissions. */
    contentPrincipal?: unknown;
    browsingContext?: {
      currentWindowGlobal?: { hasActivePeerConnections?: () => boolean };
    };
  };
  hasAttribute(name: string): boolean;
  getAttribute(name: string): string | null;
}

/** Gecko helpers for the criteria TabUnloader uses; each one is optional. */
export interface GeckoHelpers {
  webrtcUI?: { browserHasStreams(browser: unknown): boolean };
  privateBrowsing?: { isBrowserPrivate(browser: unknown): boolean };
  sessionStore?: { getTabState(tab: unknown): string };
  /** Whether a page principal holds an allowed `desktop-notification`. */
  notifications?: { allowed(principal: unknown): boolean };
}

/** Session restore's record of typed form input on one page or frame. */
export interface FormDataRecord {
  url?: string;
  id?: Record<string, unknown>;
  xpath?: Record<string, unknown>;
  innerHTML?: string;
  children?: (FormDataRecord | null)[];
}
