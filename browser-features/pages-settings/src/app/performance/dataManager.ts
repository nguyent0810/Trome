/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { rpc } from "../../lib/rpc/rpc.ts";
import {
  DEFAULT_SETTINGS,
  MIN_INACTIVE_MINUTES,
  MIN_MEMORY_THRESHOLD_MB,
  type SleepMode,
  type TabAutoUnloadSettings,
} from "#features-chrome/common/tab-auto-unload/types.ts";
import {
  migrateLegacyPattern,
  normalizeExcludePatterns,
  sanitizeSettings,
} from "#features-chrome/common/tab-auto-unload/settings.ts";
import {
  disabledHeavyFeatures,
  FEATURES_DISABLED_PREF,
  parseDisabledModules,
  withHeavyFeature,
} from "./heavyFeatures.ts";
import type { HeavyFeatureId } from "./types.ts";

export const IDLE_MEMORY_RECLAIM_PREF = "floorp.memory.idleReclaim";

export interface IdleMemoryReclaimSettings {
  enabled: boolean;
  idleThresholdSec: number;
  minIntervalSec: number;
  minResidentMB: number;
}

export const DEFAULT_IDLE_MEMORY_RECLAIM_SETTINGS: IdleMemoryReclaimSettings = {
  enabled: false,
  idleThresholdSec: 60,
  minIntervalSec: 300,
  minResidentMB: 400,
};

/**
 * Floors for the values this page offers.
 *
 * The feature clamps lower (15s / 30s). Reclaim can pause the browser,
 * so this page offers more conservative minimum intervals.
 */
export const IDLE_THRESHOLD_SEC_MIN = 60;
export const MIN_INTERVAL_SEC_MIN = 60;
export const MIN_RESIDENT_MB_MIN = 0;

/** Returns the value when it is a boolean, otherwise the fallback. */
function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Returns a finite number clamped to `min`, otherwise the fallback. */
function readNumber(value: unknown, fallback: number, min: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, value);
}

/** Normalizes untrusted pref JSON into the values this page exposes. */
export function normalizeIdleMemoryReclaimSettings(
  raw: unknown,
): IdleMemoryReclaimSettings {
  if (typeof raw !== "object" || raw === null) {
    return { ...DEFAULT_IDLE_MEMORY_RECLAIM_SETTINGS };
  }

  const source = raw as Record<string, unknown>;
  return {
    enabled: readBoolean(
      source.enabled,
      DEFAULT_IDLE_MEMORY_RECLAIM_SETTINGS.enabled,
    ),
    idleThresholdSec: readNumber(
      source.idleThresholdSec,
      DEFAULT_IDLE_MEMORY_RECLAIM_SETTINGS.idleThresholdSec,
      IDLE_THRESHOLD_SEC_MIN,
    ),
    minIntervalSec: readNumber(
      source.minIntervalSec,
      DEFAULT_IDLE_MEMORY_RECLAIM_SETTINGS.minIntervalSec,
      MIN_INTERVAL_SEC_MIN,
    ),
    minResidentMB: readNumber(
      source.minResidentMB,
      DEFAULT_IDLE_MEMORY_RECLAIM_SETTINGS.minResidentMB,
      MIN_RESIDENT_MB_MIN,
    ),
  };
}

/** Parses stored pref JSON, tolerating empty or malformed values. */
function parseSettingsJson(raw: string | null): Record<string, unknown> {
  if (!raw) {
    return {};
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return {};
    }
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Merges the exposed settings into the pref JSON.
 *
 * The pref carries more keys than this page shows (pollIntervalSec and
 * reclaimOnGhostWindows), so the existing object is kept and only the exposed
 * keys are replaced. Writing just this page's fields would silently reset a
 * hand-edited pollIntervalSec back to its default.
 */
export function mergeIdleMemoryReclaimSettings(
  existing: string | null,
  settings: IdleMemoryReclaimSettings,
): string {
  const normalized = normalizeIdleMemoryReclaimSettings(settings);
  return JSON.stringify({
    ...parseSettingsJson(existing),
    enabled: normalized.enabled,
    idleThresholdSec: normalized.idleThresholdSec,
    minIntervalSec: normalized.minIntervalSec,
    minResidentMB: normalized.minResidentMB,
  });
}

export async function getIdleMemoryReclaimSettings(): Promise<
  IdleMemoryReclaimSettings
> {
  try {
    const raw = await rpc.getStringPref(IDLE_MEMORY_RECLAIM_PREF);
    return normalizeIdleMemoryReclaimSettings(parseSettingsJson(raw));
  } catch (error) {
    console.error("[Performance] Failed to load idle reclaim settings:", error);
    return { ...DEFAULT_IDLE_MEMORY_RECLAIM_SETTINGS };
  }
}

export async function saveIdleMemoryReclaimSettings(
  settings: IdleMemoryReclaimSettings,
): Promise<void> {
  const existing = await rpc.getStringPref(IDLE_MEMORY_RECLAIM_PREF);
  await rpc.setStringPref(
    IDLE_MEMORY_RECLAIM_PREF,
    mergeIdleMemoryReclaimSettings(existing, settings),
  );
}

export const TAB_AUTO_UNLOAD_PREF = "floorp.tabs.autoUnload";
export const LEGACY_TAB_SLEEP_EXCLUSION_PREF = "floorp.tabs.sleep.exclusion";

export type { SleepMode, TabAutoUnloadSettings };

/** Shared with the feature, so both sides read and migrate the pref alike. */
export const DEFAULT_TAB_AUTO_UNLOAD_SETTINGS: TabAutoUnloadSettings =
  DEFAULT_SETTINGS;

export const MEMORY_THRESHOLD_MB_MIN = MIN_MEMORY_THRESHOLD_MB;
export const MIN_INACTIVE_MINUTES_MIN = MIN_INACTIVE_MINUTES;

/** Builds defaults with a fresh pattern array the caller can mutate. */
function createDefaultTabAutoUnloadSettings(): TabAutoUnloadSettings {
  return {
    ...DEFAULT_TAB_AUTO_UNLOAD_SETTINGS,
    excludePatterns: [],
  };
}

/**
 * Normalizes untrusted pref JSON into the values this page exposes. A pref
 * saved before modes existed gets its mode the same way the feature reads it.
 */
export function normalizeTabAutoUnloadSettings(
  raw: unknown,
): TabAutoUnloadSettings {
  return sanitizeSettings(raw);
}

/**
 * Merges the exposed settings into the pref JSON.
 *
 * Unknown keys in the stored object are kept so a hand-edited pref is not
 * silently reset.
 */
export function mergeTabAutoUnloadSettings(
  existing: string | null,
  settings: TabAutoUnloadSettings,
): string {
  const normalized = normalizeTabAutoUnloadSettings(settings);
  return JSON.stringify({
    ...parseSettingsJson(existing),
    enabled: normalized.enabled,
    mode: normalized.mode,
    memoryThresholdMB: normalized.memoryThresholdMB,
    minInactiveMinutes: normalized.minInactiveMinutes,
    excludePatterns: normalized.excludePatterns,
  });
}

/**
 * Loads the settings, falling back to the legacy pref's patterns.
 *
 * Nothing is written back, so the old pref stays untouched until the user
 * saves on this page.
 */
export async function getTabAutoUnloadSettings(): Promise<
  TabAutoUnloadSettings
> {
  try {
    const raw = await rpc.getStringPref(TAB_AUTO_UNLOAD_PREF);
    if (raw) {
      return normalizeTabAutoUnloadSettings(parseSettingsJson(raw));
    }

    // Migrate the patterns from the old tab sleep exclusion pref without
    // writing anything back. The rest of the settings keep their defaults.
    const legacyRaw = await rpc.getStringPref(LEGACY_TAB_SLEEP_EXCLUSION_PREF);
    if (!legacyRaw) {
      return createDefaultTabAutoUnloadSettings();
    }

    const legacy = parseSettingsJson(legacyRaw);
    if (!readBoolean(legacy.enabled, true)) {
      return createDefaultTabAutoUnloadSettings();
    }

    return {
      ...createDefaultTabAutoUnloadSettings(),
      // The old feature matched an unanchored glob over the whole URL, so
      // wrap each migrated rule to keep that meaning under the new matcher.
      excludePatterns: normalizeExcludePatterns(legacy.patterns).map(
        migrateLegacyPattern,
      ),
    };
  } catch (error) {
    console.error(
      "[Performance] Failed to load tab auto unload settings:",
      error,
    );
    return createDefaultTabAutoUnloadSettings();
  }
}

/**
 * Applies one intended edit to the stored settings.
 *
 * The update runs against a freshly read pref and is committed with
 * compare-and-set, so two open performance pages cannot clobber each other's
 * edits: a stale form only carries the key it meant to change, and a lost
 * race retries against the newer value instead of overwriting it.
 */
export async function updateTabAutoUnloadSettings(
  update: (current: TabAutoUnloadSettings) => Partial<TabAutoUnloadSettings>,
): Promise<TabAutoUnloadSettings> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const existing = await rpc.getStringPref(TAB_AUTO_UNLOAD_PREF);
    const current = normalizeTabAutoUnloadSettings(parseSettingsJson(existing));
    const patch = update(current);
    const next = normalizeTabAutoUnloadSettings({ ...current, ...patch });
    const merged = mergeTabAutoUnloadSettings(existing, next);
    if (merged === existing) {
      return next;
    }
    const { updated } = await rpc.compareAndSetStringPref(
      TAB_AUTO_UNLOAD_PREF,
      existing,
      merged,
    );
    if (updated) {
      return next;
    }
  }
  throw new Error("tab auto unload settings kept changing while saving");
}

/** Heavy features currently left out, or null when the pref is unreadable. */
export async function getDisabledHeavyFeatures(): Promise<
  HeavyFeatureId[] | null
> {
  try {
    return disabledHeavyFeatures(
      parseDisabledModules(await rpc.getStringPref(FEATURES_DISABLED_PREF)),
    );
  } catch (error) {
    console.error("[Performance] Failed to read the disabled features:", error);
    return null;
  }
}

interface ClearablePrefs {
  clearUserPref?(name: string): void;
}

/**
 * Removes the disabled list once it is empty, so the pref does not linger
 * in prefs.js. The page RPC has no clear call, so this works where the page
 * reaches Services directly (about:hub); elsewhere an empty array, which the
 * loader reads the same way, stays behind.
 */
function clearDisabledPref(): boolean {
  const prefs = (globalThis as { Services?: { prefs?: ClearablePrefs } })
    .Services?.prefs;
  if (typeof prefs?.clearUserPref !== "function") {
    return false;
  }
  prefs.clearUserPref(FEATURES_DISABLED_PREF);
  return true;
}

/**
 * Turns one heavy feature on or off for the next start. Written with
 * compare-and-set so a concurrent edit is retried, not overwritten.
 */
export async function setHeavyFeatureEnabled(
  id: HeavyFeatureId,
  on: boolean,
): Promise<HeavyFeatureId[]> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const existing = await rpc.getStringPref(FEATURES_DISABLED_PREF);
    const next = withHeavyFeature(parseDisabledModules(existing), id, on);
    if (next.length === 0 && clearDisabledPref()) {
      return [];
    }
    const { updated } = await rpc.compareAndSetStringPref(
      FEATURES_DISABLED_PREF,
      existing,
      JSON.stringify(next),
    );
    if (updated) {
      return disabledHeavyFeatures(next);
    }
  }
  throw new Error("the disabled feature list kept changing while saving");
}
