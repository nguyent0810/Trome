// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * The memory line at the foot of the vertical tab column: "1,9 GB · 2 thẻ,
 * 3 app đang ngủ". Numbers follow the UI locale (Vietnamese uses a decimal
 * comma), and the reading is taken at most every 30 seconds, only while the
 * window is in front and the column is open.
 */

import {
  countSleepingApps,
  formatMemory,
  memoryIndicatorText,
  type Translate,
} from "../memory-indicator/format.ts";
import {
  canMeasure,
  MEASURE_INTERVAL_MS,
  measureDelayMs,
} from "../memory-indicator/schedule.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

/** The Vietnamese strings, as in i18n/vi-VN/browser-chrome.json. */
const VI: Record<string, string> = {
  "tromeMemory.tabs": "{{count}} thẻ",
  "tromeMemory.apps": "{{count}} app",
  "tromeMemory.asleep": "{{list}} đang ngủ",
  "tromeMemory.summary": "{{memory}} · {{asleep}}",
};

/** The English strings, with i18next-style plural keys. */
const EN: Record<string, string> = {
  "tromeMemory.tabs_one": "{{count}} tab",
  "tromeMemory.tabs_other": "{{count}} tabs",
  "tromeMemory.apps_one": "{{count}} app",
  "tromeMemory.apps_other": "{{count}} apps",
  "tromeMemory.asleep": "{{list}} asleep",
  "tromeMemory.summary": "{{memory}} · {{asleep}}",
};

/** A tiny stand-in for i18next.t: plural suffix, then interpolation. */
function translator(table: Record<string, string>): Translate {
  return (key, vars = {}) => {
    const count = vars.count;
    const plural = typeof count === "number"
      ? `${key}_${count === 1 ? "one" : "other"}`
      : "";
    const template = table[plural] ?? table[key] ?? key;
    return template.replace(
      /\{\{(\w+)\}\}/g,
      (_, name: string) => String(vars[name] ?? ""),
    );
  };
}

function testFormatsVietnameseDecimalComma(): void {
  assertEquals(formatMemory(1.9 * GIB, "vi-VN"), "1,9 GB", "GB, comma");
  assertEquals(formatMemory(1.94 * GIB, "vi"), "1,9 GB", "one decimal");
  assertEquals(formatMemory(2 * GIB, "vi-VN"), "2 GB", "no trailing ,0");
  assertEquals(formatMemory(12.4 * GIB, "vi-VN"), "12 GB", "whole above 10");
  assertEquals(formatMemory(850 * MIB, "vi-VN"), "850 MB", "MB below 1 GB");
  assertEquals(formatMemory(1023.6 * MIB, "vi-VN"), "1 GB", "rounds up");
}

function testFormatsEnglishDecimalPoint(): void {
  assertEquals(formatMemory(1.9 * GIB, "en-US"), "1.9 GB", "GB, point");
  assertEquals(formatMemory(850 * MIB, "en-US"), "850 MB", "MB");
}

function testUnknownMemoryIsNull(): void {
  assertEquals(formatMemory(-1, "vi-VN"), null, "-1 is unknown");
  assertEquals(formatMemory(Number.NaN, "vi-VN"), null, "NaN is unknown");
  assertEquals(formatMemory(0, "vi-VN"), null, "0 is no reading");
}

function testVietnameseSummary(): void {
  const t = translator(VI);
  assertEquals(
    memoryIndicatorText(
      { residentBytes: 1.9 * GIB, sleepingTabs: 2, sleepingApps: 3 },
      t,
      "vi-VN",
    ),
    "1,9 GB · 2 thẻ, 3 app đang ngủ",
    "the example from the design",
  );
  assertEquals(
    memoryIndicatorText(
      { residentBytes: 1.9 * GIB, sleepingTabs: 2, sleepingApps: 0 },
      t,
      "vi-VN",
    ),
    "1,9 GB · 2 thẻ đang ngủ",
    "no sleeping apps: only tabs",
  );
  assertEquals(
    memoryIndicatorText(
      { residentBytes: 1.9 * GIB, sleepingTabs: 0, sleepingApps: 1 },
      t,
      "vi-VN",
    ),
    "1,9 GB · 1 app đang ngủ",
    "only apps",
  );
  assertEquals(
    memoryIndicatorText(
      { residentBytes: 1.9 * GIB, sleepingTabs: 0, sleepingApps: 0 },
      t,
      "vi-VN",
    ),
    "1,9 GB",
    "nothing asleep: memory alone",
  );
  assertEquals(
    memoryIndicatorText(
      { residentBytes: -1, sleepingTabs: 2, sleepingApps: null },
      t,
      "vi-VN",
    ),
    "2 thẻ đang ngủ",
    "no reading and no rail: what is known",
  );
  assertEquals(
    memoryIndicatorText(
      { residentBytes: -1, sleepingTabs: 0, sleepingApps: null },
      t,
      "vi-VN",
    ),
    "",
    "nothing known: empty",
  );
}

function testEnglishPlurals(): void {
  const t = translator(EN);
  assertEquals(
    memoryIndicatorText(
      { residentBytes: 1.9 * GIB, sleepingTabs: 1, sleepingApps: 3 },
      t,
      "en-US",
    ),
    "1.9 GB · 1 tab, 3 apps asleep",
    "singular tab, plural apps",
  );
}

function testCountsSleepingAppsSafely(): void {
  assertEquals(countSleepingApps(undefined), null, "no rail API");
  assertEquals(
    countSleepingApps(() => {
      throw new Error("rail not ready");
    }),
    null,
    "a throwing snapshot counts as unknown",
  );
  assertEquals(
    countSleepingApps(() => [
      { loaded: true },
      { loaded: false },
      { loaded: false },
    ]),
    2,
    "apps not loaded are asleep",
  );
  assertEquals(
    countSleepingApps(() => "nonsense" as unknown as { loaded: boolean }[]),
    null,
    "a malformed snapshot is unknown",
  );
}

function testMeasuresOnlyWhenSeen(): void {
  const open = { enabled: true, windowActive: true, columnOpen: true };
  assertEquals(canMeasure(open), true, "in front, column open");
  assertEquals(
    canMeasure({ ...open, windowActive: false }),
    false,
    "window in the background",
  );
  assertEquals(
    canMeasure({ ...open, columnOpen: false }),
    false,
    "column collapsed or horizontal tabs",
  );
  assertEquals(canMeasure({ ...open, enabled: false }), false, "turned off");
}

function testMeasuresAtMostEvery30Seconds(): void {
  const now = 1_800_000_000_000;
  assertEquals(MEASURE_INTERVAL_MS, 30_000, "30 s");
  assertEquals(measureDelayMs(0, now), 0, "never measured: now");
  assertEquals(measureDelayMs(now - 30_000, now), 0, "30 s ago: now");
  assertEquals(measureDelayMs(now - 10_000, now), 20_000, "10 s ago: wait");
  assertEquals(
    measureDelayMs(now + 5_000, now),
    0,
    "clock went backwards: measure now",
  );
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    {
      name: "formats memory with a Vietnamese decimal comma",
      fn: testFormatsVietnameseDecimalComma,
    },
    { name: "formats memory in English", fn: testFormatsEnglishDecimalPoint },
    { name: "unknown memory has no text", fn: testUnknownMemoryIsNull },
    { name: "Vietnamese summary line", fn: testVietnameseSummary },
    { name: "English plurals", fn: testEnglishPlurals },
    { name: "sleeping apps from the rail", fn: testCountsSleepingAppsSafely },
    { name: "measures only when seen", fn: testMeasuresOnlyWhenSeen },
    {
      name: "measures at most every 30 s",
      fn: testMeasuresAtMostEvery30Seconds,
    },
  ];
  await runTests("memoryIndicator.test.ts", tests);
}
