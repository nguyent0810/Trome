// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import enUS from "../../../src/lib/i18n/locales/en-US.json" with {
  type: "json",
};
import viVN from "../../../src/lib/i18n/locales/vi-VN.json" with {
  type: "json",
};
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../../chrome/test/utils/test_harness.ts";
import {
  DEFAULT_TAB_AUTO_UNLOAD_SETTINGS,
  getTabAutoUnloadSettings,
  LEGACY_TAB_SLEEP_EXCLUSION_PREF,
  MEMORY_THRESHOLD_MB_MIN,
  mergeTabAutoUnloadSettings,
  MIN_INACTIVE_MINUTES_MIN,
  normalizeTabAutoUnloadSettings,
  TAB_AUTO_UNLOAD_PREF,
  type TabAutoUnloadSettings,
  updateTabAutoUnloadSettings,
} from "../../../src/app/performance/dataManager.ts";

declare const Services: {
  prefs: {
    clearUserPref(name: string): void;
    getStringPref(name: string, fallback: string): string;
    setStringPref(name: string, value: string): void;
    getDefaultBranch(root: string): {
      getStringPref(name: string, fallback: string): string;
      setStringPref(name: string, value: string): void;
    };
  };
};

/**
 * Run `body` as if the browser shipped no default for `name`. Trome ships a
 * default tab auto unload config, so "nothing saved yet" also needs the
 * default branch blanked to reach the legacy migration path.
 */
async function withoutDefault(
  name: string,
  body: () => Promise<void>,
): Promise<void> {
  const defaults = Services.prefs.getDefaultBranch("");
  const original = defaults.getStringPref(name, "");
  defaults.setStringPref(name, "");
  try {
    await body();
  } finally {
    defaults.setStringPref(name, original);
  }
}

/** Builds settings for a test with the given overrides. */
function makeSettings(
  overrides: Partial<TabAutoUnloadSettings> = {},
): TabAutoUnloadSettings {
  return {
    ...DEFAULT_TAB_AUTO_UNLOAD_SETTINGS,
    ...overrides,
    excludePatterns: overrides.excludePatterns ?? [],
  };
}

/** Clears a pref, ignoring one that is already unset. */
function clearPref(name: string): void {
  try {
    Services.prefs.clearUserPref(name);
  } catch {
    // Already unset.
  }
}

/** Defaults are opt-in and the floors match the feature. */
function testDefaults(): void {
  assertEquals(
    DEFAULT_TAB_AUTO_UNLOAD_SETTINGS.enabled,
    false,
    "default must be opt-in",
  );
  assertEquals(
    DEFAULT_TAB_AUTO_UNLOAD_SETTINGS.memoryThresholdMB,
    0,
    "default memory threshold follows the machine's RAM",
  );
  assertEquals(
    DEFAULT_TAB_AUTO_UNLOAD_SETTINGS.mode,
    "balanced",
    "default mode",
  );
  assertEquals(
    DEFAULT_TAB_AUTO_UNLOAD_SETTINGS.minInactiveMinutes,
    10,
    "default inactive time",
  );
  assertEquals(
    DEFAULT_TAB_AUTO_UNLOAD_SETTINGS.excludePatterns.length,
    0,
    "default exclusions",
  );
}

/** Non-object pref JSON falls back to the defaults. */
function testNormalizeFallsBackForNonObjects(): void {
  const result = normalizeTabAutoUnloadSettings("nope");
  assertEquals(result.enabled, false, "enabled fallback");
  assertEquals(result.memoryThresholdMB, 0, "threshold fallback");
  assertEquals(result.minInactiveMinutes, 10, "inactive fallback");
  assertEquals(result.excludePatterns.length, 0, "patterns fallback");
}

/** Wrong types fall back and numeric floors are clamped. */
function testNormalizeRejectsWrongTypesAndClamps(): void {
  const result = normalizeTabAutoUnloadSettings({
    enabled: "yes",
    memoryThresholdMB: "1024",
    minInactiveMinutes: 0,
    excludePatterns: ["  example.com  ", "", "example.com", 42, "*.test"],
  });

  assertEquals(result.enabled, false, "wrong bool type");
  assertEquals(result.memoryThresholdMB, 0, "wrong number type");
  assertEquals(
    result.minInactiveMinutes,
    MIN_INACTIVE_MINUTES_MIN,
    "inactive time must be clamped to the floor",
  );
  assertEquals(
    result.excludePatterns.join(","),
    "example.com,*.test",
    "patterns must be trimmed, deduplicated, and type-checked",
  );
}

/** Memory thresholds below the floor are clamped. */
function testNormalizeClampsMemoryFloor(): void {
  const result = normalizeTabAutoUnloadSettings({ memoryThresholdMB: -10 });
  assertEquals(
    result.memoryThresholdMB,
    MEMORY_THRESHOLD_MB_MIN,
    "memory threshold must be clamped",
  );
}

/** Merging keeps keys this page does not expose. */
function testMergeKeepsUnknownKeys(): void {
  const existing = JSON.stringify({
    enabled: true,
    memoryThresholdMB: 1024,
    minInactiveMinutes: 5,
    excludePatterns: ["old.example"],
    handEditedKey: "keep-me",
  });
  const merged = JSON.parse(
    mergeTabAutoUnloadSettings(existing, makeSettings({ enabled: false })),
  ) as Record<string, unknown>;

  assertEquals(
    merged.handEditedKey,
    "keep-me",
    "unknown keys must survive a save",
  );
  assertEquals(merged.enabled, false, "exposed keys must be replaced");
  assertEquals(
    merged.excludePatterns instanceof Array &&
      (merged.excludePatterns as unknown[]).length,
    0,
    "exposed patterns must be replaced",
  );
}

/** Merging tolerates malformed stored JSON. */
function testMergeFromBrokenJson(): void {
  const merged = JSON.parse(
    mergeTabAutoUnloadSettings("{ bad json", makeSettings()),
  ) as Record<string, unknown>;
  assertEquals(
    merged.memoryThresholdMB,
    DEFAULT_TAB_AUTO_UNLOAD_SETTINGS.memoryThresholdMB,
    "broken JSON should fall back to defaults",
  );
}

/** The legacy exclusion pref supplies patterns without a write. */
async function testLegacyFallback(): Promise<void> {
  const originalNew = Services.prefs.getStringPref(TAB_AUTO_UNLOAD_PREF, "");
  const originalLegacy = Services.prefs.getStringPref(
    LEGACY_TAB_SLEEP_EXCLUSION_PREF,
    "",
  );

  try {
    clearPref(TAB_AUTO_UNLOAD_PREF);
    Services.prefs.setStringPref(
      LEGACY_TAB_SLEEP_EXCLUSION_PREF,
      JSON.stringify({ enabled: true, patterns: ["legacy.example"] }),
    );

    const loaded = await getTabAutoUnloadSettings();
    assertEquals(
      loaded.excludePatterns.join(","),
      "*legacy.example*",
      "legacy patterns should be wrapped to keep unanchored matching",
    );
    assertEquals(loaded.enabled, false, "legacy enabled state is not migrated");
  } finally {
    if (originalNew) {
      Services.prefs.setStringPref(TAB_AUTO_UNLOAD_PREF, originalNew);
    } else {
      clearPref(TAB_AUTO_UNLOAD_PREF);
    }
    if (originalLegacy) {
      Services.prefs.setStringPref(
        LEGACY_TAB_SLEEP_EXCLUSION_PREF,
        originalLegacy,
      );
    } else {
      clearPref(LEGACY_TAB_SLEEP_EXCLUSION_PREF);
    }
  }
}

async function testDisabledLegacyFallback(): Promise<void> {
  const originalNew = Services.prefs.getStringPref(TAB_AUTO_UNLOAD_PREF, "");
  const originalLegacy = Services.prefs.getStringPref(
    LEGACY_TAB_SLEEP_EXCLUSION_PREF,
    "",
  );

  try {
    clearPref(TAB_AUTO_UNLOAD_PREF);
    Services.prefs.setStringPref(
      LEGACY_TAB_SLEEP_EXCLUSION_PREF,
      JSON.stringify({ enabled: false, patterns: ["legacy.example"] }),
    );

    const loaded = await getTabAutoUnloadSettings();
    assertEquals(
      loaded.excludePatterns.length,
      0,
      "disabled legacy patterns must not become active exclusions",
    );
  } finally {
    if (originalNew) {
      Services.prefs.setStringPref(TAB_AUTO_UNLOAD_PREF, originalNew);
    } else {
      clearPref(TAB_AUTO_UNLOAD_PREF);
    }
    if (originalLegacy) {
      Services.prefs.setStringPref(
        LEGACY_TAB_SLEEP_EXCLUSION_PREF,
        originalLegacy,
      );
    } else {
      clearPref(LEGACY_TAB_SLEEP_EXCLUSION_PREF);
    }
  }
}

/** Saved settings are read back unchanged. */
async function testSaveRoundTrip(): Promise<void> {
  const original = Services.prefs.getStringPref(TAB_AUTO_UNLOAD_PREF, "");

  try {
    clearPref(TAB_AUTO_UNLOAD_PREF);
    await updateTabAutoUnloadSettings(() =>
      makeSettings({
        enabled: true,
        memoryThresholdMB: 4096,
        minInactiveMinutes: 20,
        excludePatterns: ["*.example.com"],
      })
    );

    const loaded = await getTabAutoUnloadSettings();
    assertEquals(loaded.enabled, true, "enabled should round-trip");
    assertEquals(
      loaded.memoryThresholdMB,
      4096,
      "memory threshold should round-trip",
    );
    assertEquals(
      loaded.minInactiveMinutes,
      20,
      "inactive time should round-trip",
    );
    assertEquals(
      loaded.excludePatterns.join(","),
      "*.example.com",
      "patterns should round-trip",
    );
  } finally {
    if (original) {
      Services.prefs.setStringPref(TAB_AUTO_UNLOAD_PREF, original);
    } else {
      clearPref(TAB_AUTO_UNLOAD_PREF);
    }
  }
}

/** A single-field update does not clobber edits made by another page. */
async function testUpdatePreservesOtherFields(): Promise<void> {
  const original = Services.prefs.getStringPref(TAB_AUTO_UNLOAD_PREF, "");

  try {
    clearPref(TAB_AUTO_UNLOAD_PREF);
    // Another page saved an exclusion while this form was open.
    Services.prefs.setStringPref(
      TAB_AUTO_UNLOAD_PREF,
      JSON.stringify({
        enabled: false,
        memoryThresholdMB: 1024,
        minInactiveMinutes: 5,
        excludePatterns: ["other.example"],
      }),
    );

    // This stale form only meant to change the inactive time.
    const saved = await updateTabAutoUnloadSettings(() => ({
      minInactiveMinutes: 20,
    }));
    assertEquals(saved.minInactiveMinutes, 20, "the edit applies");

    const loaded = await getTabAutoUnloadSettings();
    assertEquals(
      loaded.excludePatterns.join(","),
      "other.example",
      "another page's exclusion must survive",
    );
    assertEquals(
      loaded.memoryThresholdMB,
      1024,
      "another page's threshold must survive",
    );
    assertEquals(loaded.enabled, false, "enabled flag must survive");
  } finally {
    if (original) {
      Services.prefs.setStringPref(TAB_AUTO_UNLOAD_PREF, original);
    } else {
      clearPref(TAB_AUTO_UNLOAD_PREF);
    }
  }
}

/**
 * en-US and vi-VN (Trome's main language) expose the same non-empty keys.
 * Other languages fall back to en-US for keys they do not have yet.
 */
function testTranslationsExist(): void {
  for (const section of ["tabAutoUnload", "heavyFeatures"] as const) {
    const english = enUS.performance[section] as Record<string, unknown>;
    const vietnamese = viVN.performance[section] as Record<string, unknown>;
    const enKeys = Object.keys(english).sort();
    assertEquals(
      enKeys.join(","),
      Object.keys(vietnamese).sort().join(","),
      `en-US and vi-VN must expose the same performance.${section} keys`,
    );
    for (const key of enKeys) {
      for (
        const [lang, strings] of [["en-US", english], ["vi-VN", vietnamese]]
      ) {
        const value = (strings as Record<string, unknown>)[key];
        assert(
          typeof value === "string" && value.trim().length > 0,
          `${lang} performance.${section}.${key} must be non-empty`,
        );
      }
    }
  }
}

/** A pref saved before modes existed shows the mode the feature will use. */
function testLegacyPrefShowsMode(): void {
  assertEquals(
    normalizeTabAutoUnloadSettings({
      enabled: true,
      memoryThresholdMB: 2048,
      minInactiveMinutes: 10,
    }).mode,
    "balanced",
    "untouched old defaults",
  );
  assertEquals(
    normalizeTabAutoUnloadSettings({
      enabled: true,
      memoryThresholdMB: 3000,
      minInactiveMinutes: 10,
    }).mode,
    "custom",
    "a tuned threshold",
  );
}

/** Saving keeps the chosen mode. */
async function testModeRoundTrip(): Promise<void> {
  const original = Services.prefs.getStringPref(TAB_AUTO_UNLOAD_PREF, "");
  try {
    clearPref(TAB_AUTO_UNLOAD_PREF);
    await updateTabAutoUnloadSettings(() => ({ mode: "saver" }));
    assertEquals(
      (await getTabAutoUnloadSettings()).mode,
      "saver",
      "mode should round-trip",
    );
  } finally {
    if (original) {
      Services.prefs.setStringPref(TAB_AUTO_UNLOAD_PREF, original);
    } else {
      clearPref(TAB_AUTO_UNLOAD_PREF);
    }
  }
}

/** Runs every settings-side tab auto unload test. */
export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "tab auto unload defaults", fn: testDefaults },
    { name: "legacy prefs show their mode", fn: testLegacyPrefShowsMode },
    { name: "mode round-trips", fn: testModeRoundTrip },
    {
      name: "normalization falls back for non-objects",
      fn: testNormalizeFallsBackForNonObjects,
    },
    {
      name: "normalization rejects wrong types and clamps",
      fn: testNormalizeRejectsWrongTypesAndClamps,
    },
    {
      name: "normalization clamps the memory floor",
      fn: testNormalizeClampsMemoryFloor,
    },
    {
      name: "merge keeps unknown keys",
      fn: testMergeKeepsUnknownKeys,
    },
    {
      name: "merge recovers from broken JSON",
      fn: testMergeFromBrokenJson,
    },
    {
      name: "legacy pref supplies patterns",
      fn: () => withoutDefault(TAB_AUTO_UNLOAD_PREF, testLegacyFallback),
    },
    {
      name: "disabled legacy pref does not supply patterns",
      fn: () =>
        withoutDefault(TAB_AUTO_UNLOAD_PREF, testDisabledLegacyFallback),
    },
    {
      name: "settings save and reload",
      fn: testSaveRoundTrip,
    },
    {
      name: "single-field updates preserve other pages' edits",
      fn: testUpdatePreservesOtherFields,
    },
    {
      name: "tab auto unload translations exist",
      fn: testTranslationsExist,
    },
  ];

  await runTests("tabAutoUnload.test.ts", tests);
}
