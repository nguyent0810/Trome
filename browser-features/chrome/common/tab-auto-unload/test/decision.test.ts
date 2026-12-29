// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import type {
  SleepDecisionInput,
  SleepPolicy,
  TabSleepState,
} from "../types.ts";
import {
  hasTabsToWatch,
  keepAwakeReason,
  selectTabsToSleep,
} from "../decision.ts";
import {
  assertEquals,
  assertStringArrayEqual,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

const MINUTE = 60_000;
const NOW = 1_800_000_000_000;

/** A loaded background tab idle for `idleMinutes`, with overrides. */
function tab(
  key: string,
  idleMinutes: number,
  overrides: Partial<TabSleepState> = {},
): TabSleepState {
  return {
    key,
    url: `https://${key}.example/`,
    lastAccessed: NOW - idleMinutes * MINUTE,
    selected: false,
    visible: false,
    pinned: false,
    soundPlaying: false,
    pictureInPicture: false,
    usingWebRTC: false,
    hasUnsavedInput: false,
    loading: false,
    privateBrowsing: false,
    discarded: false,
    undiscardable: false,
    ...overrides,
  };
}

function policy(overrides: Partial<SleepPolicy> = {}): SleepPolicy {
  return {
    mode: "balanced",
    customInactiveMinutes: 10,
    minuteMs: MINUTE,
    alwaysAwake: [],
    ...overrides,
  };
}

function decide(
  tabs: TabSleepState[],
  overrides: Partial<SleepDecisionInput> = {},
): string[] {
  return selectTabsToSleep({
    tabs,
    now: NOW,
    policy: policy(),
    memoryPressure: false,
    ...overrides,
  });
}

/** Balanced sleeps a tab idle for 30 minutes and keeps a 29-minute one. */
function testBalancedSleepsAfterThirtyMinutes(): void {
  assertStringArrayEqual(
    decide([tab("old", 31), tab("fresh", 29)]),
    ["old"],
    "balanced uses a 30 minute idle limit",
  );
}

/**
 * Each protected state keeps an old tab awake, and says why. These mirror the
 * NEVER_DISCARD criteria of Gecko's TabUnloader, plus Trome's own rules:
 * pinned tabs, typed form input, loading tabs and the always-awake list.
 */
function testProtectedTabsStayAwake(): void {
  const cases: [Partial<TabSleepState>, string][] = [
    [{ discarded: true }, "asleep"],
    [{ selected: true }, "selected"],
    [{ visible: true }, "visible"],
    [{ pinned: true }, "pinned"],
    [{ soundPlaying: true }, "audio"],
    [{ pictureInPicture: true }, "pictureInPicture"],
    [{ usingWebRTC: true }, "webrtc"],
    [{ hasUnsavedInput: true }, "unsavedInput"],
    [{ loading: true }, "loading"],
    [{ privateBrowsing: true }, "private"],
    [{ undiscardable: true }, "undiscardable"],
  ];
  for (const [state, reason] of cases) {
    const protectedTab = tab("p", 120, state);
    assertEquals(
      keepAwakeReason(protectedTab, policy(), 30 * MINUTE, NOW),
      reason,
      `reason for ${JSON.stringify(state)}`,
    );
    assertStringArrayEqual(
      decide([protectedTab], { memoryPressure: true }),
      [],
      `${reason} tab never sleeps, even under memory pressure`,
    );
  }
}

/** A site on the always-awake list stays awake, subdomains included. */
function testAlwaysAwakeSitesStayAwake(): void {
  const chat = tab("chat", 120, { url: "https://chat.zalo.me/index.html" });
  const other = tab("other", 120);
  const awake = policy({ alwaysAwake: ["zalo.me"] });
  assertEquals(
    keepAwakeReason(chat, awake, 30 * MINUTE, NOW),
    "alwaysAwake",
    "always-awake reason",
  );
  assertStringArrayEqual(
    decide([chat, other], { policy: awake, memoryPressure: true }),
    ["other"],
    "only the site off the list sleeps",
  );
}

/** Saver sleeps after 10 idle minutes. */
function testSaverSleepsAfterTenMinutes(): void {
  assertStringArrayEqual(
    decide([tab("old", 11), tab("fresh", 9)], {
      policy: policy({ mode: "saver" }),
    }),
    ["old"],
    "saver uses a 10 minute idle limit",
  );
}

/** Overdue tabs come back least recently used first. */
function testOldestTabsComeFirst(): void {
  assertStringArrayEqual(
    decide([tab("b", 40), tab("a", 90), tab("c", 35)]),
    ["a", "b", "c"],
    "least recently used first",
  );
}

/** Performance mode never sleeps tabs on time alone, however old. */
function testPerformanceIgnoresIdleTime(): void {
  assertStringArrayEqual(
    decide([tab("ancient", 24 * 60)], {
      policy: policy({ mode: "performance" }),
    }),
    [],
    "performance without pressure keeps every tab",
  );
}

/**
 * Under memory pressure, performance mode sleeps one tab per check: the
 * least recently used one idle for at least 10 minutes. Memory readings lag
 * behind a discard, so one reading must not empty the whole window.
 */
function testPerformanceSleepsOneTabUnderPressure(): void {
  assertStringArrayEqual(
    decide([tab("b", 20), tab("a", 60), tab("fresh", 5)], {
      policy: policy({ mode: "performance" }),
      memoryPressure: true,
    }),
    ["a"],
    "one oldest tab under pressure",
  );
}

/**
 * Under pressure, timed modes sleep sooner: every overdue tab, plus the
 * oldest tab idle past the shorter pressure limit (10 minutes balanced).
 */
function testBalancedSleepsSoonerUnderPressure(): void {
  const tabs = [tab("overdue", 45), tab("b", 15), tab("a", 20), tab("new", 3)];
  assertStringArrayEqual(
    decide(tabs, { memoryPressure: true }),
    ["overdue", "a"],
    "overdue tabs plus one early tab",
  );
  assertStringArrayEqual(
    decide(tabs),
    ["overdue"],
    "only the overdue tab without pressure",
  );
}

/** Saver's pressure limit is 5 minutes. */
function testSaverPressureLimit(): void {
  assertStringArrayEqual(
    decide([tab("a", 6), tab("new", 4)], {
      policy: policy({ mode: "saver" }),
      memoryPressure: true,
    }),
    ["a"],
    "saver sleeps a 6 minute tab under pressure",
  );
}

/**
 * Custom keeps the pre-mode behavior: nothing without pressure, then one tab
 * per check idle for the user's own number of minutes.
 */
function testCustomKeepsLegacyBehavior(): void {
  const custom = policy({ mode: "custom", customInactiveMinutes: 45 });
  const tabs = [tab("a", 50), tab("b", 46), tab("c", 44)];
  assertStringArrayEqual(decide(tabs, { policy: custom }), [], "no pressure");
  assertStringArrayEqual(
    decide(tabs, { policy: custom, memoryPressure: true }),
    ["a"],
    "one tab past the custom idle time",
  );
}

/** The test pref shortens every limit by redefining a minute. */
function testShorterMinuteForDevChecks(): void {
  const seconds = policy({ minuteMs: 1000 });
  const idle = (key: string, seconds: number) =>
    tab(key, 0, { lastAccessed: NOW - seconds * 1000 });
  assertStringArrayEqual(
    decide([idle("a", 31), idle("b", 29)], { policy: seconds }),
    ["a"],
    "30 'minutes' become 30 seconds",
  );
}

/**
 * The check timer only needs to run while some loaded tab is in the
 * background: a window with one tab, or only sleeping background tabs, has
 * nothing to put to sleep.
 */
function testWatchOnlyLoadedBackgroundTabs(): void {
  assertEquals(
    hasTabsToWatch([tab("only", 0, { selected: true })]),
    false,
    "a lone selected tab",
  );
  assertEquals(
    hasTabsToWatch([
      tab("front", 0, { selected: true }),
      tab("asleep", 50, { discarded: true }),
    ]),
    false,
    "background tabs already asleep",
  );
  assertEquals(
    hasTabsToWatch([tab("front", 0, { selected: true }), tab("bg", 1)]),
    true,
    "a loaded background tab",
  );
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    {
      name: "balanced sleeps tabs idle for 30 minutes",
      fn: testBalancedSleepsAfterThirtyMinutes,
    },
    {
      name: "protected tabs never sleep",
      fn: testProtectedTabsStayAwake,
    },
    {
      name: "always-awake sites never sleep",
      fn: testAlwaysAwakeSitesStayAwake,
    },
    {
      name: "saver sleeps after 10 minutes",
      fn: testSaverSleepsAfterTenMinutes,
    },
    { name: "oldest tabs come first", fn: testOldestTabsComeFirst },
    {
      name: "performance ignores idle time",
      fn: testPerformanceIgnoresIdleTime,
    },
    {
      name: "performance sleeps one tab under pressure",
      fn: testPerformanceSleepsOneTabUnderPressure,
    },
    {
      name: "balanced sleeps sooner under pressure",
      fn: testBalancedSleepsSoonerUnderPressure,
    },
    { name: "saver pressure limit", fn: testSaverPressureLimit },
    {
      name: "custom keeps the legacy behavior",
      fn: testCustomKeepsLegacyBehavior,
    },
    {
      name: "a shorter minute shortens every limit",
      fn: testShorterMinuteForDevChecks,
    },
    {
      name: "only loaded background tabs need watching",
      fn: testWatchOnlyLoadedBackgroundTabs,
    },
  ];

  await runTests("decision.test.ts", tests);
}
