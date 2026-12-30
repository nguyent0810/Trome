// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  focusOverrideFor,
  focusPending,
  focusStatus,
  nextQuietChange,
  parsePanelIdList,
} from "../utils/focus-session.ts";
import type { FocusSchedule } from "../utils/type.ts";
import {
  assertEquals,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

/** Local time: 2027-01-04 is a Monday. */
function at(day: number, hour: number, minute = 0): Date {
  return new Date(2027, 0, day, hour, minute);
}

const WORKDAYS: FocusSchedule = {
  enabled: true,
  days: [1, 2, 3, 4, 5],
  start: 9 * 60,
  end: 17 * 60,
};
const NO_SCHEDULE: FocusSchedule = { ...WORKDAYS, enabled: false };

function testQuickDuration(): void {
  const override = focusOverrideFor(45, at(4, 16, 30));
  assertEquals(override.active, true, "turns focus on");
  assertEquals(override.until, at(4, 17, 15).getTime(), "45 minutes later");
}

function testStatus(): void {
  const now = at(4, 16, 30);
  const timed = focusStatus(NO_SCHEDULE, focusOverrideFor(45, now), now);
  assertEquals(timed.active, true, "a quick duration is on");
  assertEquals(timed.until, at(4, 17, 15).getTime(), "until it runs out");

  const scheduled = focusStatus(WORKDAYS, null, now);
  assertEquals(scheduled.active, true, "work hours are on");
  assertEquals(scheduled.until, at(4, 17).getTime(), "until the hours end");

  const open = focusStatus(NO_SCHEDULE, { active: true, until: null }, now);
  assertEquals(open.active, true, "toggled on without a schedule");
  assertEquals(open.until, null, "no end to show");

  const ended = focusStatus(
    NO_SCHEDULE,
    focusOverrideFor(25, at(4, 15)),
    now,
  );
  assertEquals(ended.active, false, "an override that ran out is off");

  const paused = focusStatus(WORKDAYS, { active: false, until: null }, now);
  assertEquals(paused.active, false, "paused during work hours");
}

function testPending(): void {
  const baseline = {
    zalo: { count: 2, dot: false },
    mail: { count: 4, dot: false },
    slack: { count: 0, dot: true },
  };
  const pending = focusPending(baseline, [
    { id: "zalo", unreadCount: 7, unreadDot: false },
    { id: "mail", unreadCount: 1, unreadDot: false },
    { id: "slack", unreadCount: 0, unreadDot: true },
    { id: "fb", unreadCount: 0, unreadDot: true },
    { id: "tg", unreadCount: 2, unreadDot: false },
  ]);
  assertEquals(pending.total, 7, "5 more on Zalo, 2 on a new app");
  assertEquals(
    pending.apps.map((a) => `${a.id}:${a.added}${a.dot ? "*" : ""}`).join(),
    "zalo:5,tg:2,fb:0*",
    "apps with something new, most first; a new dot counts last",
  );
}

function testIdList(): void {
  assertEquals(parsePanelIdList('["a","b",3,"a"]').join(), "a,b", "strings");
  assertEquals(parsePanelIdList("{}").length, 0, "not a list");
  assertEquals(parsePanelIdList("").length, 0, "empty pref");
}

function testOneTimerForEverything(): void {
  const now = at(4, 16, 30);
  const timed = focusOverrideFor(25, now);
  assertEquals(
    nextQuietChange(
      WORKDAYS,
      null,
      { a: at(4, 16, 40).getTime(), b: null },
      now,
    ),
    at(4, 16, 40).getTime(),
    "a mute ending before the work hours do",
  );
  assertEquals(
    nextQuietChange(NO_SCHEDULE, timed, { a: at(4, 18).getTime() }, now),
    at(4, 16, 55).getTime(),
    "focus for 25 minutes ends first",
  );
  assertEquals(
    nextQuietChange(
      NO_SCHEDULE,
      null,
      { a: at(4, 16).getTime(), b: null },
      now,
    ),
    null,
    "nothing ends by itself: no timer",
  );
}

export function runAllTests(): void {
  const tests: TestCase[] = [
    { name: "quick duration", fn: testQuickDuration },
    { name: "status", fn: testStatus },
    { name: "pending", fn: testPending },
    { name: "one timer", fn: testOneTimerForEverything },
    { name: "id list", fn: testIdList },
  ];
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
    throw new Error(`focusSession.test.ts failures: ${failures.join(" | ")}`);
  }
}
