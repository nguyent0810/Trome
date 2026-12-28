// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  DEFAULT_FOCUS_SCHEDULE,
  describeScheduleDays,
  type FocusOverride,
  type FocusSchedule,
  formatTime,
  isWithinSchedule,
  nextFocusChange,
  nextScheduleBoundary,
  parseFocusOverride,
  parseFocusSchedule,
  resolveFocusMode,
  serializeFocusSchedule,
  toggledFocusOverride,
} from "../utils/focus-mode.ts";
import {
  assert,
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

const NIGHT: FocusSchedule = {
  enabled: true,
  days: [5],
  start: 22 * 60,
  end: 6 * 60,
};

function iso(date: Date | null): string {
  return date ? date.toString() : "null";
}

function testParseSchedule(): void {
  const parsed = parseFocusSchedule(
    '{"enabled":true,"days":[1,2,3,4,5],"start":"09:00","end":"17:30"}',
  );
  assertEquals(parsed.enabled, true, "enabled");
  assertEquals(parsed.days.join(","), "1,2,3,4,5", "days");
  assertEquals(parsed.start, 540, "start in minutes");
  assertEquals(parsed.end, 1050, "end in minutes");

  for (
    const raw of [
      "",
      "nope",
      "[]",
      '{"enabled":true,"days":[1],"start":"9","end":"17:00"}',
      '{"enabled":true,"days":[1],"start":"25:00","end":"17:00"}',
      '{"enabled":true,"days":[1],"start":"09:00","end":"09:00"}',
    ]
  ) {
    assertEquals(
      parseFocusSchedule(raw).enabled,
      false,
      `malformed schedule is off: ${raw}`,
    );
  }
  const odd = parseFocusSchedule(
    '{"enabled":true,"days":[1,9,"2",1,0],"start":"08:00","end":"12:00"}',
  );
  assertEquals(odd.days.join(","), "0,1", "bad and repeated days dropped");
}

function testSerializeRoundTrip(): void {
  const text = serializeFocusSchedule(WORKDAYS);
  const back = parseFocusSchedule(text);
  assertEquals(back.start, WORKDAYS.start, "start round-trips");
  assertEquals(back.end, WORKDAYS.end, "end round-trips");
  assert(text.includes('"09:00"'), "stored as HH:MM for about:config");
  assertEquals(formatTime(17 * 60 + 5), "17:05", "label time");
  assertEquals(
    DEFAULT_FOCUS_SCHEDULE.enabled,
    false,
    "the default schedule is off",
  );
}

function testWithinDaySchedule(): void {
  assertEquals(isWithinSchedule(WORKDAYS, at(4, 8, 59)), false, "before");
  assertEquals(isWithinSchedule(WORKDAYS, at(4, 9)), true, "at start");
  assertEquals(isWithinSchedule(WORKDAYS, at(4, 16, 59)), true, "inside");
  assertEquals(isWithinSchedule(WORKDAYS, at(4, 17)), false, "end excluded");
  assertEquals(isWithinSchedule(WORKDAYS, at(9, 10)), false, "Saturday off");
  assertEquals(
    isWithinSchedule({ ...WORKDAYS, enabled: false }, at(4, 10)),
    false,
    "disabled schedule",
  );
}

function testOvernightSchedule(): void {
  // Friday 22:00 until Saturday 06:00.
  assertEquals(isWithinSchedule(NIGHT, at(8, 21, 59)), false, "Fri before");
  assertEquals(isWithinSchedule(NIGHT, at(8, 23)), true, "Fri night");
  assertEquals(isWithinSchedule(NIGHT, at(9, 5, 59)), true, "Sat morning");
  assertEquals(isWithinSchedule(NIGHT, at(9, 6)), false, "Sat 06:00 ends");
  assertEquals(isWithinSchedule(NIGHT, at(9, 23)), false, "Sat night off");
  assertEquals(isWithinSchedule(NIGHT, at(8, 3)), false, "Fri morning off");
}

function testNextBoundary(): void {
  assertEquals(
    iso(nextScheduleBoundary(WORKDAYS, at(4, 8))),
    iso(at(4, 9)),
    "next start today",
  );
  assertEquals(
    iso(nextScheduleBoundary(WORKDAYS, at(4, 9))),
    iso(at(4, 17)),
    "at the start, the next boundary is the end",
  );
  assertEquals(
    iso(nextScheduleBoundary(WORKDAYS, at(8, 18))),
    iso(at(11, 9)),
    "Friday evening -> Monday morning",
  );
  assertEquals(
    iso(nextScheduleBoundary(NIGHT, at(8, 23))),
    iso(at(9, 6)),
    "overnight end on the next day",
  );
  assertEquals(
    iso(nextScheduleBoundary(NIGHT, at(9, 7))),
    iso(at(15, 22)),
    "next Friday night",
  );
  assertEquals(
    nextScheduleBoundary({ ...WORKDAYS, enabled: false }, at(4, 8)),
    null,
    "no boundary without a schedule",
  );
  assertEquals(
    nextScheduleBoundary({ ...WORKDAYS, days: [] }, at(4, 8)),
    null,
    "no boundary without days",
  );
}

function testEveryDayAdjacentRanges(): void {
  // 00:00-24:00 is not expressible; 06:00-06:01 every day still works.
  const daily: FocusSchedule = {
    enabled: true,
    days: [0, 1, 2, 3, 4, 5, 6],
    start: 6 * 60,
    end: 6 * 60 + 1,
  };
  assertEquals(
    iso(nextScheduleBoundary(daily, at(4, 6, 1))),
    iso(at(5, 6)),
    "daily: next morning",
  );
}

function testOverrides(): void {
  assertEquals(parseFocusOverride(""), null, "empty override");
  assertEquals(parseFocusOverride("{}"), null, "incomplete override");
  const forever = parseFocusOverride('{"active":true,"until":null}');
  assertEquals(forever?.active, true, "manual on");
  assertEquals(forever?.until, null, "until the user turns it off");

  const off: FocusSchedule = { ...WORKDAYS, enabled: false };
  assertEquals(resolveFocusMode(off, null, at(4, 10)), false, "default off");
  assertEquals(
    resolveFocusMode(off, { active: true, until: null }, at(4, 10)),
    true,
    "manual on without schedule",
  );
  assertEquals(resolveFocusMode(WORKDAYS, null, at(4, 10)), true, "scheduled");
  assertEquals(resolveFocusMode(WORKDAYS, null, at(4, 18)), false, "after");

  const pause: FocusOverride = {
    active: false,
    until: at(4, 17).getTime(),
  };
  assertEquals(
    resolveFocusMode(WORKDAYS, pause, at(4, 12)),
    false,
    "override wins until it expires",
  );
  assertEquals(
    resolveFocusMode(WORKDAYS, pause, at(5, 10)),
    true,
    "expired override gives way to the schedule",
  );
}

function testToggle(): void {
  const off: FocusSchedule = { ...WORKDAYS, enabled: false };
  const manual = toggledFocusOverride(off, null, at(4, 10));
  assertEquals(manual.active, true, "toggle turns it on");
  assertEquals(manual.until, null, "without schedule it lasts");
  const back = toggledFocusOverride(off, manual, at(4, 11));
  assertEquals(back.active, false, "toggle again turns it off");

  const pause = toggledFocusOverride(WORKDAYS, null, at(4, 10));
  assertEquals(pause.active, false, "pausing during work hours");
  assertEquals(
    pause.until,
    at(4, 17).getTime(),
    "the pause ends at the next boundary",
  );
  const early = toggledFocusOverride(WORKDAYS, null, at(9, 10));
  assertEquals(early.active, true, "Saturday: turn on by hand");
  assertEquals(early.until, at(11, 9).getTime(), "until Monday's start");
}

function testNextChange(): void {
  const off: FocusSchedule = { ...WORKDAYS, enabled: false };
  assertEquals(nextFocusChange(off, null, at(4, 10)), null, "nothing to wait");
  assertEquals(
    nextFocusChange(off, { active: true, until: null }, at(4, 10)),
    null,
    "a lasting override needs no timer",
  );
  assertEquals(
    iso(nextFocusChange(WORKDAYS, null, at(4, 10))),
    iso(at(4, 17)),
    "schedule boundary",
  );
  const shortPause: FocusOverride = {
    active: false,
    until: at(4, 12).getTime(),
  };
  assertEquals(
    iso(nextFocusChange(WORKDAYS, shortPause, at(4, 10))),
    iso(at(4, 12)),
    "an override ending sooner comes first",
  );
  assertEquals(
    iso(nextFocusChange(off, shortPause, at(4, 10))),
    iso(at(4, 12)),
    "an override expiring without a schedule",
  );
}

function testDescribeDays(): void {
  const labels = {
    everyDay: "every day",
    weekdays: "weekdays",
    weekend: "weekends",
    // Sunday first, as Date.getDay() counts.
    names: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  };
  assertEquals(describeScheduleDays([1, 2, 3, 4, 5], labels), "weekdays", "");
  assertEquals(
    describeScheduleDays([0, 1, 2, 3, 4, 5, 6], labels),
    "every day",
    "all",
  );
  assertEquals(describeScheduleDays([0, 6], labels), "weekends", "weekend");
  assertEquals(
    describeScheduleDays([0, 1, 3], labels),
    "Mon, Wed, Sun",
    "listed Monday first",
  );
  assertEquals(describeScheduleDays([], labels), "", "no days");
}

export function runAllTests(): void {
  const tests: TestCase[] = [
    { name: "parse schedule", fn: testParseSchedule },
    { name: "serialize schedule", fn: testSerializeRoundTrip },
    { name: "within-day schedule", fn: testWithinDaySchedule },
    { name: "overnight schedule", fn: testOvernightSchedule },
    { name: "next boundary", fn: testNextBoundary },
    { name: "daily boundary", fn: testEveryDayAdjacentRanges },
    { name: "overrides", fn: testOverrides },
    { name: "toggle", fn: testToggle },
    { name: "next change", fn: testNextChange },
    { name: "describe days", fn: testDescribeDays },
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
    throw new Error(`focusMode.test.ts failures: ${failures.join(" | ")}`);
  }
}
