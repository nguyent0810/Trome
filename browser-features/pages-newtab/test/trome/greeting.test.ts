// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  greetingPeriod,
  msUntilNextMinute,
} from "../../src/components/TromeHome/greeting.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";

const tests: TestCase[] = [
  {
    name: "every hour maps to the Vietnamese day period",
    fn: () => {
      const expected = [
        "night", // 0
        "night",
        "night",
        "night",
        "morning", // 4
        "morning",
        "morning",
        "morning",
        "morning",
        "morning",
        "morning", // 10
        "noon", // 11
        "noon", // 12
        "afternoon", // 13
        "afternoon",
        "afternoon",
        "afternoon",
        "afternoon", // 17
        "evening", // 18
        "evening",
        "evening",
        "evening", // 21
        "night", // 22
        "night", // 23
      ];
      for (let hour = 0; hour < 24; hour++) {
        assertEquals(greetingPeriod(hour), expected[hour], `hour ${hour}`);
      }
    },
  },
  {
    name: "out of range hours wrap instead of failing",
    fn: () => {
      assertEquals(greetingPeriod(24), "night", "24 is midnight");
      assertEquals(greetingPeriod(-1), "night", "-1 is 23h");
      assertEquals(greetingPeriod(Number.NaN), "morning", "NaN falls back");
    },
  },
  {
    name: "clock wakes at the next minute boundary",
    fn: () => {
      const at = (s: number, ms: number) => new Date(2026, 0, 1, 9, 30, s, ms);
      assertEquals(msUntilNextMinute(at(0, 0)), 60_000, "on the minute");
      assertEquals(msUntilNextMinute(at(59, 500)), 500, "half a second left");
      assertEquals(msUntilNextMinute(at(15, 250)), 44_750, "mid minute");
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("greeting.test.ts", tests);
}
