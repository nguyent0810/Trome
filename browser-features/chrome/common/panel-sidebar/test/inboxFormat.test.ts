// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { formatClock } from "../utils/inbox-format.ts";
import {
  assertEquals,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

function at(day: number, hour: number, minute = 0): number {
  return new Date(2027, 0, day, hour, minute).getTime();
}

function testClock(): void {
  const now = at(4, 16, 30);
  assertEquals(formatClock(at(4, 17, 15), now), "17:15", "today: the time");
  assertEquals(formatClock(at(4, 9, 5), now), "9:05", "no leading zero");
  assertEquals(formatClock(at(5, 7), now), "7:00 5/1", "another day: the date");
}

export function runAllTests(): void {
  const tests: TestCase[] = [{ name: "clock", fn: testClock }];
  const failures: string[] = [];
  for (const test of tests) {
    try {
      test.fn();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${test.name}: ${message}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`inboxFormat.test.ts failures: ${failures.join(" | ")}`);
  }
}
