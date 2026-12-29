/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Reading the tab auto unload prefs. Pure, and shared with the settings page
 * so both sides migrate an old pref the same way.
 */

import {
  DEFAULT_SETTINGS,
  DEFAULT_STATS,
  LEGACY_DEFAULT_INACTIVE_MINUTES,
  LEGACY_DEFAULT_THRESHOLD_MB,
  MIN_INACTIVE_MINUTES,
  MIN_MEMORY_THRESHOLD_MB,
  SLEEP_MODES,
  type SleepMode,
  type SleepPolicy,
  type TabAutoUnloadSettings,
  type TabAutoUnloadStats,
} from "./types.ts";
import { autoMemoryThresholdMB } from "./memory.ts";

/** Returns the value when it is a boolean, otherwise the fallback. */
function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/**
 * Returns a finite number clamped to `min`, otherwise the fallback.
 */
function readNumber(value: unknown, fallback: number, min: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, value);
}

/**
 * Trims, drops empty entries, and removes duplicates while keeping the order
 * the user entered.
 */
export function normalizeExcludePatterns(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const seen = new Set<string>();
  const patterns: string[] = [];
  for (const value of raw) {
    if (typeof value !== "string") {
      continue;
    }
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    patterns.push(trimmed);
  }
  return patterns;
}

function isSleepMode(value: unknown): value is SleepMode {
  return typeof value === "string" &&
    (SLEEP_MODES as readonly string[]).includes(value);
}

/**
 * The mode of a pref saved before modes existed.
 *
 * The settings page always wrote both numbers. When they still equal the old
 * shipped default, the user never tuned them and gets the new default mode;
 * tuned numbers keep their old meaning as `custom`.
 */
function legacyMode(threshold: number, minutes: number): SleepMode {
  return threshold === LEGACY_DEFAULT_THRESHOLD_MB &&
      minutes === LEGACY_DEFAULT_INACTIVE_MINUTES
    ? DEFAULT_SETTINGS.mode
    : "custom";
}

/** Normalizes untrusted pref JSON into safe settings. */
export function sanitizeSettings(raw: unknown): TabAutoUnloadSettings {
  if (typeof raw !== "object" || raw === null) {
    return { ...DEFAULT_SETTINGS, excludePatterns: [] };
  }

  const source = raw as Record<string, unknown>;
  const memoryThresholdMB = readNumber(
    source.memoryThresholdMB,
    DEFAULT_SETTINGS.memoryThresholdMB,
    MIN_MEMORY_THRESHOLD_MB,
  );
  const minInactiveMinutes = readNumber(
    source.minInactiveMinutes,
    DEFAULT_SETTINGS.minInactiveMinutes,
    MIN_INACTIVE_MINUTES,
  );
  const settings: TabAutoUnloadSettings = {
    enabled: readBoolean(source.enabled, DEFAULT_SETTINGS.enabled),
    mode: DEFAULT_SETTINGS.mode,
    memoryThresholdMB,
    minInactiveMinutes,
    excludePatterns: normalizeExcludePatterns(source.excludePatterns),
  };

  if (isSleepMode(source.mode)) {
    return { ...settings, mode: source.mode };
  }
  if (
    typeof source.memoryThresholdMB !== "number" &&
    typeof source.minInactiveMinutes !== "number"
  ) {
    return settings;
  }
  const mode = legacyMode(
    typeof source.memoryThresholdMB === "number"
      ? memoryThresholdMB
      : LEGACY_DEFAULT_THRESHOLD_MB,
    typeof source.minInactiveMinutes === "number"
      ? minInactiveMinutes
      : LEGACY_DEFAULT_INACTIVE_MINUTES,
  );
  return mode === "custom"
    ? { ...settings, mode }
    : { ...settings, mode, memoryThresholdMB: 0 };
}

/**
 * Browser-wide memory in MB above which tabs sleep sooner. Only `custom`
 * honors a hand-set number; 0 or any other mode follows the machine's RAM.
 */
export function effectiveThresholdMB(
  settings: TabAutoUnloadSettings,
  memsizeBytes: number,
): number {
  if (settings.mode === "custom" && settings.memoryThresholdMB > 0) {
    return settings.memoryThresholdMB;
  }
  return autoMemoryThresholdMB(memsizeBytes);
}

/** The part of the settings the sleep decision reads. */
export function sleepPolicy(
  settings: TabAutoUnloadSettings,
  minuteMs: number,
): SleepPolicy {
  return {
    mode: settings.mode,
    customInactiveMinutes: settings.minInactiveMinutes,
    alwaysAwake: settings.excludePatterns,
    minuteMs,
  };
}

/** Normalizes untrusted pref JSON into safe stats. */
export function sanitizeStats(raw: unknown): TabAutoUnloadStats {
  if (typeof raw !== "object" || raw === null) {
    return { ...DEFAULT_STATS };
  }

  const source = raw as Record<string, unknown>;
  return {
    lastRunAt: readNumber(source.lastRunAt, DEFAULT_STATS.lastRunAt, 0),
    lastResidentBytes: readNumber(
      source.lastResidentBytes,
      DEFAULT_STATS.lastResidentBytes,
      -1,
    ),
    lastUnloadAt: readNumber(
      source.lastUnloadAt,
      DEFAULT_STATS.lastUnloadAt,
      0,
    ),
    unloadCount: readNumber(
      source.unloadCount,
      DEFAULT_STATS.unloadCount,
      0,
    ),
  };
}
export interface LegacyTabSleepExclusionSettings {
  enabled: boolean;
  patterns: string[];
}

/** Reads the old tab sleep exclusion pref JSON, including its enabled flag. */
export function legacySettings(raw: string): LegacyTabSleepExclusionSettings {
  if (!raw) {
    return { enabled: false, patterns: [] };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return { enabled: false, patterns: [] };
    }
    const source = parsed as Record<string, unknown>;
    return {
      // The old feature defaulted to enabled, so a missing flag keeps that
      // behavior.
      enabled: readBoolean(source.enabled, true),
      patterns: normalizeExcludePatterns(source.patterns),
    };
  } catch {
    return { enabled: false, patterns: [] };
  }
}

/** Reads the patterns from the old tab sleep exclusion pref JSON. */
export function legacyPatterns(raw: string): string[] {
  return legacySettings(raw).patterns;
}

/**
 * Wraps a migrated legacy rule so matchPattern keeps its original meaning:
 * the old feature matched an unanchored glob over the whole URL, which the
 * bare string no longer expresses once it looks like a domain.
 */
export function migrateLegacyPattern(pattern: string): string {
  return `*${pattern}*`;
}
