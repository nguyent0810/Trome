// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  DEFAULT_SETTINGS,
  LEGACY_TAB_SLEEP_EXCLUSION_PREF,
  MIN_INACTIVE_MINUTES,
  TAB_AUTO_UNLOAD_PREF,
  TAB_AUTO_UNLOAD_STATS_PREF,
} from "../types.ts";
import {
  effectiveThresholdMB,
  legacyPatterns,
  legacySettings,
  migrateLegacyPattern,
  normalizeExcludePatterns,
  sanitizeSettings,
  sanitizeStats,
  sleepPolicy,
} from "../settings.ts";
import { matchPattern, shouldExcludeUrl } from "../patterns.ts";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

/** Defaults stay opt-in and the pref names stay stable. */
function testDefaultSettingsContract(): void {
  assertEquals(DEFAULT_SETTINGS.enabled, false, "default must be opt-in");
  assertEquals(DEFAULT_SETTINGS.mode, "balanced", "default mode");
  assertEquals(
    DEFAULT_SETTINGS.memoryThresholdMB,
    0,
    "default memory threshold follows the machine's RAM",
  );
  assertEquals(
    DEFAULT_SETTINGS.minInactiveMinutes,
    10,
    "default inactive time",
  );
  assertEquals(
    DEFAULT_SETTINGS.excludePatterns.length,
    0,
    "default exclusions",
  );
  assertEquals(
    TAB_AUTO_UNLOAD_PREF,
    "floorp.tabs.autoUnload",
    "pref name should stay stable",
  );
  assertEquals(
    TAB_AUTO_UNLOAD_STATS_PREF,
    "floorp.tabs.autoUnload.stats",
    "stats pref name should stay stable",
  );
  assertEquals(
    LEGACY_TAB_SLEEP_EXCLUSION_PREF,
    "floorp.tabs.sleep.exclusion",
    "legacy pref name should stay stable",
  );
}

/** Non-object pref JSON falls back to the defaults. */
function testSanitizeFallsBackForNonObjects(): void {
  const result = sanitizeSettings("nope");
  assertEquals(result.enabled, DEFAULT_SETTINGS.enabled, "enabled fallback");
  assertEquals(
    result.memoryThresholdMB,
    DEFAULT_SETTINGS.memoryThresholdMB,
    "threshold fallback",
  );
  assertEquals(
    result.minInactiveMinutes,
    DEFAULT_SETTINGS.minInactiveMinutes,
    "inactive fallback",
  );
  assertEquals(result.excludePatterns.length, 0, "patterns fallback");
}

/** Wrong types fall back and numeric floors are clamped. */
function testSanitizeRejectsWrongTypesAndClamps(): void {
  const result = sanitizeSettings({
    enabled: "yes",
    memoryThresholdMB: "1024",
    minInactiveMinutes: 0,
    excludePatterns: ["  example.com  ", "", "example.com", 42, "*.test"],
  });

  assertEquals(result.enabled, DEFAULT_SETTINGS.enabled, "wrong bool type");
  assertEquals(
    result.memoryThresholdMB,
    DEFAULT_SETTINGS.memoryThresholdMB,
    "wrong number type",
  );
  assertEquals(
    result.minInactiveMinutes,
    MIN_INACTIVE_MINUTES,
    "inactive time must be clamped to the floor",
  );
  assertEquals(
    result.excludePatterns.join(","),
    "example.com,*.test",
    "patterns must be trimmed, deduplicated, and type-checked",
  );
}

/** Valid pref JSON round-trips unchanged. */
function testSanitizeAcceptsValidValues(): void {
  const result = sanitizeSettings({
    enabled: true,
    memoryThresholdMB: 512,
    minInactiveMinutes: 30,
    excludePatterns: ["mail.example.com"],
  });
  assertEquals(result.enabled, true, "enabled should round-trip");
  assertEquals(result.memoryThresholdMB, 512, "threshold should round-trip");
  assertEquals(result.minInactiveMinutes, 30, "inactive should round-trip");
  assertEquals(
    result.excludePatterns[0],
    "mail.example.com",
    "patterns should round-trip",
  );
}

/** Stats keep valid numbers and fall back otherwise. */
function testSanitizeStats(): void {
  const result = sanitizeStats({
    lastRunAt: 100,
    lastUnloadAt: 50,
    unloadCount: 3,
  });
  assertEquals(result.lastRunAt, 100, "lastRunAt");
  assertEquals(result.lastUnloadAt, 50, "lastUnloadAt");
  assertEquals(result.unloadCount, 3, "unloadCount");

  const fallback = sanitizeStats({ lastRunAt: -1, unloadCount: "x" });
  assertEquals(fallback.lastRunAt, 0, "negative timestamps are clamped");
  assertEquals(fallback.unloadCount, 0, "wrong types fall back");
}

/** Patterns are trimmed, deduplicated, and type-checked. */
function testNormalizeExcludePatterns(): void {
  assertEquals(
    normalizeExcludePatterns([" a ", "a", "", "b"]).join(","),
    "a,b",
    "patterns should be trimmed and deduplicated",
  );
  assertEquals(
    normalizeExcludePatterns("nope").length,
    0,
    "non-arrays should be empty",
  );
}

/** Bare and wildcard domains match the domain and its subdomains. */
function testMatchDomainAndSubdomain(): void {
  assert(
    matchPattern("https://example.com/path", "example.com"),
    "bare domain should match",
  );
  assert(
    matchPattern("https://sub.example.com/path", "example.com"),
    "bare domain should match subdomains",
  );
  assert(
    matchPattern("https://sub.example.com/path", "*.example.com"),
    "wildcard should match subdomains",
  );
  assert(
    matchPattern("https://example.com/path", "*.example.com"),
    "wildcard should match the apex domain too",
  );
  assert(
    !matchPattern("https://notexample.com/", "example.com"),
    "domain matching must not match a suffix of another host",
  );
  assert(
    !matchPattern("https://mozilla.org/", "example.com"),
    "unrelated domains should not match",
  );
  assert(
    matchPattern("https://EXAMPLE.com/", "example.com"),
    "matching should be case-insensitive",
  );
}

/** Full URL patterns support prefixes, wildcards, and literal symbols. */
function testMatchFullUrl(): void {
  assert(
    matchPattern("https://mail.example.com/inbox", "https://mail.example.com"),
    "a full URL without a wildcard should act as a prefix",
  );
  assert(
    matchPattern(
      "https://mail.example.com/inbox?q=1",
      "https://mail.example.com/*",
    ),
    "a full URL wildcard should match a path",
  );
  assert(
    !matchPattern("https://example.com/", "https://mail.example.com/*"),
    "a different host should not match",
  );
  assert(
    matchPattern("https://example.com/a+b", "https://example.com/a+b"),
    "regex special characters must be treated literally",
  );
}

function testMatchSchemeLessPathPattern(): void {
  assert(
    matchPattern("https://example.com/path/deep", "example.com/path/*"),
    "a scheme-less path pattern should match the full URL",
  );
  assert(
    matchPattern("https://sub.example.com/path/deep", "*.example.com/path/*"),
    "a wildcard domain path pattern should match subdomains",
  );
  assert(
    !matchPattern("https://example.com/other", "example.com/path/*"),
    "a path pattern should not match a different path",
  );
  assert(
    matchPattern("https://example.com/path/deep", "example.com/path"),
    "a scheme-less path without a wildcard should act as a prefix",
  );
}

/**
 * Patterns that are not domain or URL forms keep the retired tab-sleep
 * feature's unanchored glob matching so migrated exclusions still protect.
 */
function testMatchLegacyGlobPatterns(): void {
  assert(
    matchPattern("https://example.com/", "*"),
    "a bare wildcard should match every tab",
  );
  assert(
    matchPattern("about:blank", "*"),
    "a bare wildcard should match non-URL tabs",
  );
  assert(
    matchPattern("https://m.youtube.com/", "*youtube*"),
    "an infix wildcard should match anywhere in the URL",
  );
  assert(
    !matchPattern("https://example.com/", "*youtube*"),
    "an infix wildcard should not match an unrelated URL",
  );
  assert(
    matchPattern("https://example.com/admin/panel", "/admin"),
    "a path fragment should match anywhere in the URL",
  );
  assert(
    !matchPattern("https://example.com/home", "/admin"),
    "a missing fragment should not match",
  );
  assert(
    matchPattern("https://m.youtube.com/", "**youtube**"),
    "adjacent wildcards collapse without changing what matches",
  );
  assert(
    !matchPattern("https://example.com/", "**youtube**"),
    "collapsed adjacent wildcards still reject non-matches",
  );
  assertEquals(
    migrateLegacyPattern("intranet"),
    "*intranet*",
    "domain-shaped legacy rules are wrapped for unanchored matching",
  );
  assert(
    matchPattern(
      "https://portal.example/tools/intranet",
      migrateLegacyPattern("intranet"),
    ),
    "a migrated domain-shaped rule still matches inside the URL",
  );
}

/** An empty pattern matches nothing. */
function testMatchEmptyPattern(): void {
  assert(
    !matchPattern("https://example.com/", "   "),
    "an empty pattern must not match everything",
  );
}

/** A URL is excluded when any pattern matches; an empty list excludes none. */
function testShouldExcludeUrl(): void {
  assert(
    shouldExcludeUrl("https://docs.example.com/a", ["*.example.com"]),
    "any matching pattern should exclude",
  );
  assert(
    !shouldExcludeUrl("https://mozilla.org/", ["*.example.com"]),
    "non-matching URL should not be excluded",
  );
  assert(
    !shouldExcludeUrl("https://example.com/", []),
    "an empty list excludes nothing",
  );
}

/** Legacy exclusion prefs are parsed defensively. */
function testLegacyPatterns(): void {
  assertEquals(
    legacyPatterns('{"enabled":true,"patterns":["a.com"," a.com ","b.com"]}')
      .join(","),
    "a.com,b.com",
    "legacy patterns should be normalized",
  );
  assertEquals(legacyPatterns("").length, 0, "empty legacy pref");
  assertEquals(legacyPatterns("{bad json").length, 0, "broken legacy pref");
  assertEquals(
    legacyPatterns('{"patterns":"nope"}').length,
    0,
    "non-array legacy patterns",
  );
}

function testLegacySettingsPreserveEnabled(): void {
  const enabled = legacySettings(
    '{"enabled":true,"patterns":["a.com","b.com"]}',
  );
  assert(enabled.enabled, "enabled legacy settings should stay enabled");
  assertEquals(enabled.patterns.join(","), "a.com,b.com", "enabled patterns");

  const disabled = legacySettings(
    '{"enabled":false,"patterns":["a.com","b.com"]}',
  );
  assert(!disabled.enabled, "disabled legacy settings should stay disabled");
  assertEquals(
    disabled.patterns.join(","),
    "a.com,b.com",
    "disabled patterns should remain readable",
  );

  const missing = legacySettings('{"patterns":["a.com"]}');
  assert(missing.enabled, "missing enabled should keep the old default");
}

/**
 * A pref saved before modes existed keeps working. Values equal to the old
 * shipped default (2048 MB, 10 minutes) mean the user never tuned them, so
 * they move to the new default mode; tuned values keep their old meaning as
 * the `custom` mode.
 */
function testLegacyPrefMigratesToMode(): void {
  const untouched = sanitizeSettings({
    enabled: true,
    memoryThresholdMB: 2048,
    minInactiveMinutes: 10,
    excludePatterns: ["zalo.me"],
  });
  assertEquals(untouched.mode, "balanced", "old defaults become balanced");
  assertEquals(
    untouched.memoryThresholdMB,
    0,
    "old default threshold becomes automatic",
  );
  assertEquals(untouched.excludePatterns[0], "zalo.me", "list is kept");

  const tuned = sanitizeSettings({
    enabled: true,
    memoryThresholdMB: 4096,
    minInactiveMinutes: 20,
  });
  assertEquals(tuned.mode, "custom", "tuned values become custom");
  assertEquals(tuned.memoryThresholdMB, 4096, "tuned threshold kept");
  assertEquals(tuned.minInactiveMinutes, 20, "tuned idle time kept");

  assertEquals(
    sanitizeSettings({ enabled: true }).mode,
    "balanced",
    "no numbers at all means balanced",
  );
}

/** A saved mode round-trips; an unknown one is treated as missing. */
function testModeRoundTrips(): void {
  assertEquals(
    sanitizeSettings({ mode: "saver", memoryThresholdMB: 4096 }).mode,
    "saver",
    "explicit mode wins over tuned numbers",
  );
  assertEquals(
    sanitizeSettings({ mode: "turbo" }).mode,
    "balanced",
    "unknown mode falls back",
  );
}

/** Only custom mode uses a hand-set threshold; the rest follow the RAM. */
function testEffectiveThreshold(): void {
  const gib8 = 8 * 1024 * 1024 * 1024;
  assertEquals(
    effectiveThresholdMB(
      sanitizeSettings({ mode: "custom", memoryThresholdMB: 3000 }),
      gib8,
    ),
    3000,
    "custom keeps its own threshold",
  );
  assertEquals(
    effectiveThresholdMB(
      sanitizeSettings({ mode: "custom", memoryThresholdMB: 0 }),
      gib8,
    ),
    2458,
    "custom with 0 is automatic",
  );
  assertEquals(
    effectiveThresholdMB(
      sanitizeSettings({ mode: "saver", memoryThresholdMB: 3000 }),
      gib8,
    ),
    2458,
    "other modes are automatic",
  );
}

/** Settings become the policy the decision reads. */
function testSleepPolicy(): void {
  const policy = sleepPolicy(
    sanitizeSettings({
      mode: "custom",
      minInactiveMinutes: 25,
      excludePatterns: ["zalo.me"],
    }),
    60_000,
  );
  assertEquals(policy.mode, "custom", "mode");
  assertEquals(policy.customInactiveMinutes, 25, "custom idle minutes");
  assertEquals(policy.alwaysAwake[0], "zalo.me", "always-awake list");
  assertEquals(policy.minuteMs, 60_000, "minute length");
}

/** Unicode domains match the punycode hostnames URLs carry. */
function testMatchInternationalDomain(): void {
  assert(
    matchPattern("https://xn--bcher-kva.de/shop", "bücher.de"),
    "unicode pattern matches the punycode host",
  );
  assert(
    matchPattern("https://www.xn--bcher-kva.de/", "*.bücher.de"),
    "unicode wildcard matches subdomains",
  );
  assert(
    !matchPattern("https://example.de/", "bücher.de"),
    "other hosts still do not match",
  );
}

/** Runs every tab auto unload test. */
export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    {
      name: "tab auto unload default settings contract",
      fn: testDefaultSettingsContract,
    },
    {
      name: "settings fall back for non-objects",
      fn: testSanitizeFallsBackForNonObjects,
    },
    {
      name: "settings reject wrong types and clamp floors",
      fn: testSanitizeRejectsWrongTypesAndClamps,
    },
    {
      name: "settings accept valid values",
      fn: testSanitizeAcceptsValidValues,
    },
    {
      name: "stats are sanitized",
      fn: testSanitizeStats,
    },
    {
      name: "exclude patterns are normalized",
      fn: testNormalizeExcludePatterns,
    },
    {
      name: "domain patterns match domains and subdomains",
      fn: testMatchDomainAndSubdomain,
    },
    {
      name: "full URL patterns match",
      fn: testMatchFullUrl,
    },
    {
      name: "scheme-less path patterns match full URLs",
      fn: testMatchSchemeLessPathPattern,
    },
    {
      name: "migrated glob patterns keep legacy matching",
      fn: testMatchLegacyGlobPatterns,
    },
    {
      name: "empty patterns match nothing",
      fn: testMatchEmptyPattern,
    },
    {
      name: "shouldExcludeUrl handles lists",
      fn: testShouldExcludeUrl,
    },
    {
      name: "legacy patterns are read safely",
      fn: testLegacyPatterns,
    },
    {
      name: "legacy settings preserve the enabled flag",
      fn: testLegacySettingsPreserveEnabled,
    },
    {
      name: "legacy prefs migrate to a mode",
      fn: testLegacyPrefMigratesToMode,
    },
    { name: "modes round-trip", fn: testModeRoundTrips },
    { name: "effective memory threshold", fn: testEffectiveThreshold },
    { name: "settings become a sleep policy", fn: testSleepPolicy },
    { name: "international domains match", fn: testMatchInternationalDomain },
  ];

  await runTests("tabAutoUnload.test.ts", tests);
}
