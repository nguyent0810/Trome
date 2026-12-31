/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Each Trome switch reads and writes through the code its full settings
 * page already uses, so there is one place that knows each setting.
 */

import { rpc } from "../../lib/rpc/rpc.ts";
import {
  getIdleMemoryReclaimSettings,
  getTabAutoUnloadSettings,
  saveIdleMemoryReclaimSettings,
  updateTabAutoUnloadSettings,
} from "../performance/dataManager.ts";
import {
  getPanelSidebarSettings,
  savePanelSidebarSettings,
} from "../sidebar/dataManager.ts";
import type { TromeSwitchAdapter, TromeSwitchId } from "./types.ts";

/** Pref read by the tab column's memory line (default on). */
export const MEMORY_INDICATOR_PREF = "trome.tabs.memoryIndicator";
/** Pref of "Ghé xem" (Peek); the switch shows only once it exists. */
export const PEEK_PREF = "trome.peek.enabled";
/**
 * Firefox's address bar autofill (default on). Unikey/EVKey type a mark by
 * sending Backspace then the new letter; while autofill has selected the
 * rest of an address, that Backspace deletes the selection instead, so
 * "dd" becomes "dđ". Turning autofill off is the fix that does not guess.
 */
/**
 * Compact mode (Ctrl+Alt+C hides the tab column and top bar): this pref says
 * whether new windows start compact. Optional: hidden when the pref is
 * missing.
 */
export const COMPACT_MODE_PREF = "floorp.zenmode.enabled";
export const URL_AUTOFILL_PREF = "browser.urlbar.autoFill";
/**
 * Minutes a hidden app that notifies through push (Telegram) stays loaded;
 * 0 keeps it running like other chat apps. Read by the app bar
 * (panel-sidebar/utils/push-wake.ts), which defaults to 5.
 */
export const PUSH_SLEEP_MINUTES_PREF = "trome.panel.pushSleepMinutes";
export const DEFAULT_PUSH_SLEEP_MINUTES = 5;

/** A plain boolean pref. `fallback` is used when the pref has no value. */
function boolPref(
  name: string,
  fallback: boolean | null,
): TromeSwitchAdapter {
  return {
    read: async () => (await rpc.getBoolPref(name)) ?? fallback,
    write: (value) => rpc.setBoolPref(name, value),
  };
}

export const TROME_SWITCHES: Record<TromeSwitchId, TromeSwitchAdapter> = {
  // The chrome mirrors this native pref into the Floorp tab bar style.
  verticalTabs: boolPref("sidebar.verticalTabs", false),
  appRail: {
    read: async () => (await getPanelSidebarSettings())?.enabled ?? true,
    write: async (enabled) => {
      const current = await getPanelSidebarSettings();
      if (!current) throw new Error("app bar settings are not available");
      await savePanelSidebarSettings({ ...current, enabled });
    },
  },
  appSleepOnClose: {
    read: async () => (await getPanelSidebarSettings())?.autoUnload ?? null,
    write: async (autoUnload) => {
      const current = await getPanelSidebarSettings();
      if (!current) throw new Error("app bar settings are not available");
      await savePanelSidebarSettings({ ...current, autoUnload });
    },
  },
  pushSleep: {
    read: async () =>
      ((await rpc.getIntPref(PUSH_SLEEP_MINUTES_PREF)) ??
        DEFAULT_PUSH_SLEEP_MINUTES) > 0,
    write: async (on) => {
      const current = (await rpc.getIntPref(PUSH_SLEEP_MINUTES_PREF)) ??
        DEFAULT_PUSH_SLEEP_MINUTES;
      // Turning it back on keeps a delay the user chose before.
      if (on && current > 0) return;
      await rpc.setIntPref(
        PUSH_SLEEP_MINUTES_PREF,
        on ? DEFAULT_PUSH_SLEEP_MINUTES : 0,
      );
    },
  },
  peek: boolPref(PEEK_PREF, null),
  smartSleep: {
    read: async () => (await getTabAutoUnloadSettings()).enabled,
    write: async (enabled) => {
      await updateTabAutoUnloadSettings(() => ({ enabled }));
    },
  },
  memoryIndicator: boolPref(MEMORY_INDICATOR_PREF, true),
  idleReclaim: {
    read: async () => (await getIdleMemoryReclaimSettings()).enabled,
    write: async (enabled) => {
      const current = await getIdleMemoryReclaimSettings();
      await saveIdleMemoryReclaimSettings({ ...current, enabled });
    },
  },
  keyboardShortcuts: boolPref("floorp.keyboardshortcut.enabled", true),
  urlAutofill: boolPref(URL_AUTOFILL_PREF, true),
  compactMode: boolPref(COMPACT_MODE_PREF, null),
};
