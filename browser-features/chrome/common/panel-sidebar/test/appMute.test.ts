// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  isAppMuted,
  morningMuteIsToday,
  muteUntil,
  nextMuteExpiry,
  parseAppMutes,
  pruneAppMutes,
  serializeAppMutes,
  withAppMute,
  withoutAppMute,
} from "../utils/app-mute.ts";
import {
  assertEquals,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

/** Local time: 2027-01-04 is a Monday. */
function at(day: number, hour: number, minute = 0): Date {
  return new Date(2027, 0, day, hour, minute);
}

function testDurations(): void {
  const now = at(4, 16, 30);
  assertEquals(
    muteUntil("hour", now),
    at(4, 17, 30).getTime(),
    "one hour from now",
  );
  assertEquals(
    muteUntil("morning", now),
    at(5, 7).getTime(),
    "tomorrow morning is 7:00 the next day",
  );
  assertEquals(
    muteUntil("morning", at(5, 2)),
    at(5, 7).getTime(),
    "after midnight, the coming 7:00",
  );
  assertEquals(
    muteUntil("morning", at(5, 7)),
    at(6, 7).getTime(),
    "at 7:00 sharp, the next morning",
  );
  assertEquals(
    muteUntil("morning", now, 8),
    at(5, 8).getTime(),
    "the morning hour is adjustable",
  );
  assertEquals(muteUntil("forever", now), null, "until unmuted");
}

function testParse(): void {
  const mutes = parseAppMutes('{"a":1000,"b":null,"c":"x","d":-1}');
  assertEquals(JSON.stringify(mutes), '{"a":1000,"b":null}', "valid only");
  assertEquals(JSON.stringify(parseAppMutes("nope")), "{}", "bad JSON");
  assertEquals(JSON.stringify(parseAppMutes("[1]")), "{}", "not a map");
  assertEquals(
    serializeAppMutes(parseAppMutes('{"a":5,"b":null}')),
    '{"a":5,"b":null}',
    "round trip",
  );
}

function testMutedAt(): void {
  const mutes = { a: 2000, b: null };
  assertEquals(isAppMuted(mutes, "a", 1999), true, "before the end");
  assertEquals(isAppMuted(mutes, "a", 2000), false, "ends on time");
  assertEquals(isAppMuted(mutes, "b", 1e15), true, "until unmuted");
  assertEquals(isAppMuted(mutes, "c", 0), false, "never muted");
}

function testEdit(): void {
  const one = withAppMute({}, "a", 10);
  const two = withAppMute(one, "b", null);
  assertEquals(JSON.stringify(one), '{"a":10}', "first mute");
  assertEquals(JSON.stringify(two), '{"a":10,"b":null}', "inputs untouched");
  assertEquals(
    JSON.stringify(withoutAppMute(two, "a")),
    '{"b":null}',
    "unmute",
  );
}

function testExpiry(): void {
  const mutes = { a: 3000, b: null, c: 1000, d: 5000 };
  assertEquals(nextMuteExpiry(mutes, 2000), 3000, "soonest end still ahead");
  assertEquals(nextMuteExpiry({ b: null }, 0), null, "nothing ends by itself");
  assertEquals(
    JSON.stringify(pruneAppMutes(mutes, 3000)),
    '{"b":null,"d":5000}',
    "ended mutes are dropped",
  );
  assertEquals(
    JSON.stringify(pruneAppMutes(mutes, 0, new Set(["a", "b"]))),
    '{"a":3000,"b":null}',
    "removed apps are dropped",
  );
}

function testMorningLabel(): void {
  assertEquals(
    morningMuteIsToday(at(5, 2)),
    true,
    "after midnight: 7:00 this morning",
  );
  assertEquals(
    morningMuteIsToday(at(5, 6, 59)),
    true,
    "6:59: still this morning",
  );
  assertEquals(morningMuteIsToday(at(5, 7)), false, "from 7:00: tomorrow");
  assertEquals(morningMuteIsToday(at(4, 22)), false, "evening: tomorrow");
}

export function runAllTests(): void {
  const tests: TestCase[] = [
    { name: "durations", fn: testDurations },
    { name: "morning label", fn: testMorningLabel },
    { name: "parse", fn: testParse },
    { name: "muted at", fn: testMutedAt },
    { name: "edit", fn: testEdit },
    { name: "expiry", fn: testExpiry },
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
    throw new Error(`appMute.test.ts failures: ${failures.join(" | ")}`);
  }
}
