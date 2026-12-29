/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Smart tab sleep: the Gecko side.
 *
 * This file only reads tab state off Gecko, keeps a sparse timer and
 * discards tabs. Which tabs sleep is decided in `decision.ts`, and the prefs
 * are read in `settings.ts`; both are pure and tested.
 */

import { onCleanup } from "solid-js";
import { noraComponent, NoraComponentBase } from "#features-chrome/utils/base";
import {
  CHECK_INTERVAL_MS,
  DEFAULT_SETTINGS,
  DEFAULT_STATS,
  LEGACY_TAB_SLEEP_EXCLUSION_PREF,
  MEMORY_READING_MAX_AGE_MS,
  TAB_AUTO_UNLOAD_PREF,
  TAB_AUTO_UNLOAD_STATS_PREF,
  TAB_AUTO_UNLOAD_TEST_MINUTE_PREF,
  type TabAutoUnloadSettings,
  type TabAutoUnloadStats,
  type TabSleepState,
} from "./types.ts";
import {
  effectiveThresholdMB,
  legacySettings,
  migrateLegacyPattern,
  sanitizeSettings,
  sanitizeStats,
  sleepPolicy,
} from "./settings.ts";
import { shouldExcludeUrl } from "./patterns.ts";
import { hasTabsToWatch, selectTabsToSleep } from "./decision.ts";
import { isUnderMemoryPressure } from "./memory.ts";

type BrowserTab = XULElement & {
  undiscardable?: boolean;
  selected?: boolean;
  pinned?: boolean;
  pictureinpicture?: boolean;
  soundPlaying?: boolean;
  lastAccessed?: number;
  linkedPanel?: string;
  linkedBrowser?: {
    isConnected?: boolean;
    docShellIsActive?: boolean;
    currentURI?: { spec: string };
    browsingContext?: {
      currentWindowGlobal?: { hasActivePeerConnections?: () => boolean };
    };
  };
};

type ExtendedGBrowser = typeof globalThis.gBrowser & {
  addTabsProgressListener: (listener: object) => void;
  removeTabsProgressListener: (listener: object) => void;
  prepareDiscardBrowser: (tab: BrowserTab) => Promise<void>;
  discardBrowser: (tab: BrowserTab) => boolean;
  getTabForBrowser: (browser: nsIBrowser) => BrowserTab | null;
};

interface GeckoHelpers {
  webrtcUI?: { browserHasStreams(browser: unknown): boolean };
  privateBrowsing?: { isBrowserPrivate(browser: unknown): boolean };
  sessionStore?: { getTabState(tab: unknown): string };
}

/** Tab events after which the set of background tabs may have changed. */
const WATCH_EVENTS = ["TabOpen", "TabSelect", "TabBrowserInserted"];

/** Attribute marking tabs this feature made undiscardable. */
const EXCLUDED_ATTRIBUTE = "floorp-auto-unload-excluded";

/** Lazily imports the helpers Gecko's TabUnloader uses for its criteria. */
function loadGeckoHelpers(): GeckoHelpers {
  const helpers: GeckoHelpers = {};
  try {
    helpers.webrtcUI = (
      ChromeUtils.importESModule("resource:///modules/webrtcUI.sys.mjs") as {
        webrtcUI?: GeckoHelpers["webrtcUI"];
      }
    ).webrtcUI;
  } catch {
    // WebRTC stream detection is best-effort.
  }
  try {
    helpers.privateBrowsing = (
      ChromeUtils.importESModule(
        "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
      ) as { PrivateBrowsingUtils?: GeckoHelpers["privateBrowsing"] }
    ).PrivateBrowsingUtils;
  } catch {
    // Private-browsing detection is best-effort.
  }
  helpers.sessionStore = (globalThis as unknown as {
    SessionStore?: GeckoHelpers["sessionStore"];
  }).SessionStore;
  return helpers;
}

/** Current URL of a tab, or "" while it has no usable URI. */
function tabUrl(tab: BrowserTab): string {
  try {
    return tab.linkedBrowser?.currentURI?.spec ?? "";
  } catch {
    return "";
  }
}

/** Whether the tab has camera, microphone, screen or peer connections. */
function usesWebRTC(tab: BrowserTab, helpers: GeckoHelpers): boolean {
  const browser = tab.linkedBrowser;
  if (!browser) {
    return false;
  }
  try {
    return Boolean(
      helpers.webrtcUI?.browserHasStreams(browser) ||
        browser.browsingContext?.currentWindowGlobal
          ?.hasActivePeerConnections?.(),
    );
  } catch {
    // Unknown counts as in use: a call must never be cut off.
    return true;
  }
}

/**
 * Whether the page holds form input the user typed.
 *
 * Session restore already records the fields a user changed on the current
 * page (`formdata` in the tab state), the same data it would restore after a
 * crash. Reading it serializes the tab's state, so it is only done for a tab
 * about to sleep.
 */
function hasTypedInput(tab: BrowserTab, helpers: GeckoHelpers): boolean {
  try {
    const raw = helpers.sessionStore?.getTabState(tab);
    if (!raw) {
      return false;
    }
    const state = JSON.parse(raw) as {
      formdata?: { id?: object; xpath?: object; innerHTML?: string };
    };
    const formdata = state.formdata;
    if (!formdata) {
      return false;
    }
    return Object.keys(formdata.id ?? {}).length > 0 ||
      Object.keys(formdata.xpath ?? {}).length > 0 ||
      Boolean(formdata.innerHTML);
  } catch {
    // Unknown counts as typed: losing a draft is worse than a missed sleep.
    return true;
  }
}

/** Reads what the decision needs to know about one tab. */
function readTabState(
  key: string,
  tab: BrowserTab,
  helpers: GeckoHelpers,
  now: number,
  withTypedInput: boolean,
): TabSleepState {
  const browser = tab.linkedBrowser;
  let visible = false;
  let privateBrowsing = false;
  try {
    visible = Boolean(browser?.docShellIsActive);
    privateBrowsing = Boolean(
      browser && helpers.privateBrowsing?.isBrowserPrivate(browser),
    );
  } catch {
    privateBrowsing = true;
  }
  const lastAccessed = typeof tab.lastAccessed === "number" &&
      Number.isFinite(tab.lastAccessed)
    ? tab.lastAccessed
    : now;
  return {
    key,
    url: tabUrl(tab),
    lastAccessed,
    selected: Boolean(tab.selected),
    visible,
    pinned: Boolean(tab.pinned),
    soundPlaying: Boolean(tab.soundPlaying),
    pictureInPicture: Boolean(tab.pictureinpicture),
    usingWebRTC: usesWebRTC(tab, helpers),
    hasUnsavedInput: withTypedInput && hasTypedInput(tab, helpers),
    loading: tab.hasAttribute("busy"),
    privateBrowsing,
    discarded: !tab.linkedPanel || tab.hasAttribute("pending") ||
      !browser?.isConnected,
    undiscardable: Boolean(tab.undiscardable) &&
      tab.getAttribute(EXCLUDED_ATTRIBUTE) !== "true",
  };
}

/** Reads resident memory for the parent and every content process. */
async function readTotalResident(): Promise<number> {
  try {
    const info = await ChromeUtils.requestProcInfo();
    const children = info.children ?? [];
    return children.reduce(
      (total, child) => total + (child.memory ?? 0),
      info.memory ?? 0,
    );
  } catch (error) {
    console.error("[TabAutoUnload] requestProcInfo failed:", error);
    return -1;
  }
}

/** Physical RAM of the machine in bytes, or 0 when Gecko cannot tell. */
function readMemsize(): number {
  try {
    const value = Services.sysinfo.getProperty("memsize") as unknown;
    return typeof value === "number" ? value : 0;
  } catch {
    return 0;
  }
}

@noraComponent(import.meta.hot)
export default class TabAutoUnload extends NoraComponentBase {
  // These are assigned in init(), not with field initializers. The base class
  // constructor calls init() before derived field initializers run, so any
  // emitted field here would overwrite everything init() just set up. `declare`
  // keeps the type without emitting a runtime field.
  declare private settings: TabAutoUnloadSettings;
  declare private minuteMs: number;
  declare private lastLowMemoryAt: number;
  declare private prefObserver: nsIObserver | null;
  declare private memoryObserver: nsIObserver | null;
  declare private progressListener: object | null;
  declare private tabOpenListener: ((event: Event) => void) | null;
  declare private watchListener: (() => void) | null;
  declare private checkTimerId: ReturnType<typeof setTimeout> | null;
  declare private checking: boolean;
  declare private disposed: boolean;

  /** Wires up prefs, tab listeners, and the check timer. */
  init(): void {
    this.settings = { ...DEFAULT_SETTINGS, excludePatterns: [] };
    this.minuteMs = 60_000;
    this.lastLowMemoryAt = 0;
    this.prefObserver = null;
    this.memoryObserver = null;
    this.progressListener = null;
    this.tabOpenListener = null;
    this.watchListener = null;
    this.checkTimerId = null;
    this.checking = false;
    this.disposed = false;

    this.migrateLegacyPref();
    this.clearStatsUserPref();
    this.settings = this.loadSettings();
    this.minuteMs = this.loadMinuteMs();
    this.setupPrefObserver();
    this.setupMemoryObserver();
    this.setupTabListeners();
    this.applyToAllTabs();
    this.armTimer();
    onCleanup(() => this.teardown());
  }

  /**
   * Moves the old Design page patterns into the new pref once.
   *
   * Only an enabled legacy setting is migrated. When it is disabled, the pref
   * is left untouched so the saved patterns are not silently turned into
   * active exclusions.
   *
   * The old pref is cleared after a successful migration so a user who later
   * empties the new exclusion list does not get the old patterns back.
   */
  private migrateLegacyPref(): void {
    try {
      const current = Services.prefs.getStringPref(TAB_AUTO_UNLOAD_PREF, "");
      if (current) {
        return;
      }

      const legacy = Services.prefs.getStringPref(
        LEGACY_TAB_SLEEP_EXCLUSION_PREF,
        "",
      );
      if (!legacy) {
        return;
      }

      const legacySettingsValue = legacySettings(legacy);
      if (!legacySettingsValue.enabled) {
        return;
      }

      Services.prefs.setStringPref(
        TAB_AUTO_UNLOAD_PREF,
        JSON.stringify({
          ...DEFAULT_SETTINGS,
          excludePatterns: legacySettingsValue.patterns.map(
            migrateLegacyPattern,
          ),
        }),
      );
      Services.prefs.clearUserPref(LEGACY_TAB_SLEEP_EXCLUSION_PREF);
    } catch (error) {
      console.error("[TabAutoUnload] Failed to migrate legacy pref:", error);
    }
  }

  /** Reads and sanitizes the settings pref. */
  private loadSettings(): TabAutoUnloadSettings {
    try {
      const raw = Services.prefs.getStringPref(TAB_AUTO_UNLOAD_PREF, "");
      if (!raw) {
        return { ...DEFAULT_SETTINGS, excludePatterns: [] };
      }
      return sanitizeSettings(JSON.parse(raw));
    } catch (error) {
      console.error("[TabAutoUnload] Failed to load settings:", error);
      return { ...DEFAULT_SETTINGS, excludePatterns: [] };
    }
  }

  /** Length of a minute: 60 s unless the test pref shortens it. */
  private loadMinuteMs(): number {
    const value = Services.prefs.getIntPref(
      TAB_AUTO_UNLOAD_TEST_MINUTE_PREF,
      60_000,
    );
    return value >= 100 ? value : 60_000;
  }

  /** Reads and sanitizes the shared memory reading and counters. */
  private loadStats(): TabAutoUnloadStats {
    try {
      const raw = Services.prefs.getStringPref(
        TAB_AUTO_UNLOAD_STATS_PREF,
        "",
      );
      return raw ? sanitizeStats(JSON.parse(raw)) : { ...DEFAULT_STATS };
    } catch (error) {
      console.error("[TabAutoUnload] Failed to load stats:", error);
      return { ...DEFAULT_STATS };
    }
  }

  /**
   * Drops stats left in user prefs by earlier builds.
   *
   * The value is shared state, not a setting, so it must not stay in the
   * user's prefs or prefs.js.
   */
  private clearStatsUserPref(): void {
    try {
      if (Services.prefs.prefHasUserValue(TAB_AUTO_UNLOAD_STATS_PREF)) {
        Services.prefs.clearUserPref(TAB_AUTO_UNLOAD_STATS_PREF);
      }
    } catch (error) {
      console.error("[TabAutoUnload] Failed to clear stats user pref:", error);
    }
  }

  /**
   * Publishes the state every window shares.
   *
   * Writing to the default branch keeps the value in memory: all chrome
   * windows in this process see it, but nothing is persisted to prefs.js.
   */
  private saveStats(stats: TabAutoUnloadStats): void {
    try {
      Services.prefs
        .getDefaultBranch("")
        .setStringPref(TAB_AUTO_UNLOAD_STATS_PREF, JSON.stringify(stats));
    } catch (error) {
      console.error("[TabAutoUnload] Failed to save stats:", error);
    }
  }

  /** Re-applies exclusions and the timer when the settings change. */
  private setupPrefObserver(): void {
    this.prefObserver = {
      observe: (_subject: nsISupports, topic: string, data: string) => {
        if (topic !== "nsPref:changed") {
          return;
        }
        if (data === TAB_AUTO_UNLOAD_PREF) {
          this.settings = this.loadSettings();
          this.applyToAllTabs();
        } else if (data === TAB_AUTO_UNLOAD_TEST_MINUTE_PREF) {
          this.minuteMs = this.loadMinuteMs();
        } else {
          return;
        }
        this.clearTimer();
        this.armTimer();
      },
    };

    Services.prefs.addObserver(TAB_AUTO_UNLOAD_PREF, this.prefObserver);
    Services.prefs.addObserver(
      TAB_AUTO_UNLOAD_TEST_MINUTE_PREF,
      this.prefObserver,
    );
  }

  /**
   * Listens for Gecko's low-memory warning. On Windows it fires when commit
   * space or physical memory runs low, so tabs sleep sooner right away
   * instead of at the next tick.
   */
  private setupMemoryObserver(): void {
    this.memoryObserver = {
      observe: () => {
        this.lastLowMemoryAt = Date.now();
        if (this.settings.enabled && !this.disposed) {
          this.clearTimer();
          void this.check();
        }
      },
    };
    Services.obs.addObserver(this.memoryObserver, "memory-pressure");
  }

  /** Keeps exclusions current and wakes the timer when tabs change. */
  private setupTabListeners(): void {
    const gBrowser = globalThis.gBrowser as ExtendedGBrowser;

    this.tabOpenListener = (event: Event) => {
      const tab = (event as CustomEvent).target as BrowserTab;
      // Give the tab a moment to get its initial URI.
      setTimeout(() => {
        if (!this.disposed) {
          this.updateTabDiscardability(tab);
        }
      }, 100);
    };
    globalThis.addEventListener("TabOpen", this.tabOpenListener);

    this.watchListener = () => this.armTimer();
    for (const type of WATCH_EVENTS) {
      globalThis.addEventListener(type, this.watchListener);
    }

    this.progressListener = {
      onLocationChange: (browser: nsIBrowser) => {
        if (this.disposed) {
          return;
        }
        // TabsProgressListener passes the browser whose location changed, so
        // only that tab needs re-checking here.
        const tab = (globalThis.gBrowser as ExtendedGBrowser).getTabForBrowser(
          browser,
        );
        if (tab) {
          this.updateTabDiscardability(tab);
        }
      },
    };
    gBrowser.addTabsProgressListener(this.progressListener);
  }

  /** This window's tabs keyed for one decision round. */
  private snapshot(
    helpers: GeckoHelpers,
    now: number,
  ): { states: TabSleepState[]; tabs: Map<string, BrowserTab> } {
    const tabs = new Map<string, BrowserTab>();
    const states: TabSleepState[] = [];
    (globalThis.gBrowser.tabs as BrowserTab[]).forEach((tab, index) => {
      const key = String(index);
      tabs.set(key, tab);
      states.push(readTabState(key, tab, helpers, now, false));
    });
    return { states, tabs };
  }

  /**
   * Schedules the next check, but only while the feature is on and this
   * window has a loaded background tab. Without one there is nothing to put
   * to sleep, so the main process is not woken at all.
   */
  private armTimer(): void {
    if (this.disposed || !this.settings.enabled || this.checkTimerId) {
      return;
    }
    const { states } = this.snapshot({}, Date.now());
    if (!hasTabsToWatch(states)) {
      return;
    }
    const interval = Math.min(
      CHECK_INTERVAL_MS,
      Math.max(1000, this.minuteMs),
    );
    this.checkTimerId = setTimeout(() => {
      this.checkTimerId = null;
      void this.check();
    }, interval);
  }

  /** Stops the check timer if it is pending. */
  private clearTimer(): void {
    if (this.checkTimerId !== null) {
      clearTimeout(this.checkTimerId);
      this.checkTimerId = null;
    }
  }

  /**
   * Whether memory is short. The reading is shared across windows for a
   * while, so several windows do not each ask every process for its size.
   */
  private async readMemoryPressure(now: number): Promise<boolean> {
    const stats = this.loadStats();
    let residentBytes = stats.lastResidentBytes;
    if (now - stats.lastRunAt >= MEMORY_READING_MAX_AGE_MS) {
      // Claim the reading before the await so other windows reuse it.
      this.saveStats({ ...stats, lastRunAt: now });
      residentBytes = await readTotalResident();
      this.saveStats({
        ...this.loadStats(),
        lastRunAt: now,
        lastResidentBytes: residentBytes,
      });
    }
    return isUnderMemoryPressure({
      residentBytes,
      thresholdMB: effectiveThresholdMB(this.settings, readMemsize()),
      lastLowMemoryAt: this.lastLowMemoryAt,
      now,
    });
  }

  /** Puts the tabs the decision picks to sleep, then re-arms the timer. */
  private async check(): Promise<void> {
    if (this.checking || this.disposed || !this.settings.enabled) {
      return;
    }
    this.checking = true;
    try {
      const helpers = loadGeckoHelpers();
      const now = Date.now();
      const policy = sleepPolicy(this.settings, this.minuteMs);
      const { states, tabs } = this.snapshot(helpers, now);
      const input = { tabs: states, now, policy, memoryPressure: false };
      let keys = selectTabsToSleep(input);
      // Ask the processes for their memory only when it could change the
      // answer.
      const withPressure = selectTabsToSleep({
        ...input,
        memoryPressure: true,
      });
      if (
        withPressure.length > keys.length &&
        await this.readMemoryPressure(now)
      ) {
        keys = withPressure;
      }
      for (const key of keys) {
        const tab = tabs.get(key);
        if (this.disposed || !this.settings.enabled) {
          return;
        }
        if (tab) {
          await this.sleepTab(tab, helpers);
        }
      }
    } catch (error) {
      console.error("[TabAutoUnload] Check failed:", error);
    } finally {
      this.checking = false;
      this.armTimer();
    }
  }

  /**
   * Discards one tab after re-reading its state: prepareDiscardBrowser
   * yields, and the user may have switched to the tab or started typing,
   * playing audio or a call in the meantime.
   */
  private async sleepTab(
    tab: BrowserTab,
    helpers: GeckoHelpers,
  ): Promise<void> {
    const gBrowser = globalThis.gBrowser as ExtendedGBrowser;
    const policy = sleepPolicy(this.settings, this.minuteMs);
    // The pressure limit is the shortest one, so a tab the user went back
    // to in the meantime fails it too.
    const recheck = () =>
      selectTabsToSleep({
        tabs: [readTabState("tab", tab, helpers, Date.now(), true)],
        now: Date.now(),
        policy,
        memoryPressure: true,
      }).length === 1;
    try {
      if (!recheck()) {
        return;
      }
      await gBrowser.prepareDiscardBrowser(tab);
      if (this.disposed || !this.settings.enabled || !recheck()) {
        return;
      }
      if (!gBrowser.discardBrowser(tab)) {
        return;
      }
    } catch (error) {
      console.error("[TabAutoUnload] Failed to unload tab:", error);
      return;
    }
    const stats = this.loadStats();
    this.saveStats({
      ...stats,
      lastUnloadAt: Date.now(),
      unloadCount: stats.unloadCount + 1,
    });
  }

  /** Re-applies the exclusion state to every open tab. */
  private applyToAllTabs(): void {
    const tabs = globalThis.gBrowser.tabs as BrowserTab[];
    for (const tab of tabs) {
      this.updateTabDiscardability(tab);
    }
  }

  /**
   * Marks or unmarks one tab as undiscardable for the always-awake list.
   */
  private updateTabDiscardability(tab: BrowserTab): void {
    const url = tabUrl(tab);
    if (!url) {
      return;
    }

    // The list protects tabs even while smart sleep is off, because it also
    // applies to Firefox's own low-memory unloader.
    if (shouldExcludeUrl(url, this.settings.excludePatterns)) {
      tab.undiscardable = true;
      tab.setAttribute(EXCLUDED_ATTRIBUTE, "true");
    } else if (tab.getAttribute(EXCLUDED_ATTRIBUTE) === "true") {
      // Only remove our own exclusion; another feature may have set it.
      tab.undiscardable = false;
      tab.removeAttribute(EXCLUDED_ATTRIBUTE);
    }
  }

  /** Removes the timer, observers, and listeners when the window closes. */
  private teardown(): void {
    this.disposed = true;
    this.clearTimer();

    if (this.prefObserver) {
      try {
        Services.prefs.removeObserver(TAB_AUTO_UNLOAD_PREF, this.prefObserver);
        Services.prefs.removeObserver(
          TAB_AUTO_UNLOAD_TEST_MINUTE_PREF,
          this.prefObserver,
        );
      } catch (error) {
        console.error("[TabAutoUnload] Failed to remove pref observer:", error);
      }
      this.prefObserver = null;
    }

    if (this.memoryObserver) {
      try {
        Services.obs.removeObserver(this.memoryObserver, "memory-pressure");
      } catch (error) {
        console.error(
          "[TabAutoUnload] Failed to remove memory observer:",
          error,
        );
      }
      this.memoryObserver = null;
    }

    if (this.tabOpenListener) {
      globalThis.removeEventListener("TabOpen", this.tabOpenListener);
      this.tabOpenListener = null;
    }

    if (this.watchListener) {
      for (const type of WATCH_EVENTS) {
        globalThis.removeEventListener(type, this.watchListener);
      }
      this.watchListener = null;
    }

    if (this.progressListener) {
      try {
        (globalThis.gBrowser as ExtendedGBrowser).removeTabsProgressListener(
          this.progressListener,
        );
      } catch (error) {
        console.error(
          "[TabAutoUnload] Failed to remove progress listener:",
          error,
        );
      }
      this.progressListener = null;
    }
  }
}
