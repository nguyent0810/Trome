// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { FocusMuteLedger } from "../utils/focus-mute-ledger.ts";
import {
  assertEquals,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

type FakeBrowser = { name: string };

function restored(ledger: FocusMuteLedger<FakeBrowser>): string {
  return ledger.takeRestorable().map(([id]) => id).join(",");
}

function testMutesOnlyFirstSightOfUnmuted(): void {
  const ledger = new FocusMuteLedger<FakeBrowser>();
  const a = { name: "a" };
  const b = { name: "b" };
  assertEquals(ledger.observe("a", a, false), true, "unmuted panel is muted");
  assertEquals(ledger.observe("a", a, false), false, "only once per browser");
  assertEquals(ledger.observe("b", b, true), false, "already muted: left");
  assertEquals(restored(ledger), "a", "only what focus mode muted");
  assertEquals(restored(ledger), "", "restore empties the ledger");
}

function testReloadedBrowserIsMutedAgain(): void {
  const ledger = new FocusMuteLedger<FakeBrowser>();
  ledger.observe("a", { name: "first" }, false);
  assertEquals(
    ledger.observe("a", { name: "reloaded" }, false),
    true,
    "a panel loaded again gets a new browser",
  );
  const entries = ledger.takeRestorable();
  assertEquals(entries.length, 1, "one entry per panel");
  assertEquals(entries[0][1].name, "reloaded", "the current browser");
}

function testUserToggleIsForgotten(): void {
  const ledger = new FocusMuteLedger<FakeBrowser>();
  const a = { name: "a" };
  ledger.observe("a", a, false);
  // The user unmutes, then mutes again by hand during focus mode.
  ledger.forget("a");
  assertEquals(ledger.observe("a", a, true), false, "not muted again");
  assertEquals(restored(ledger), "", "leaving focus keeps the user's mute");
}

function testNewSessionStartsFresh(): void {
  const ledger = new FocusMuteLedger<FakeBrowser>();
  const a = { name: "a" };
  ledger.observe("a", a, false);
  ledger.takeRestorable();
  assertEquals(
    ledger.observe("a", a, false),
    true,
    "the next focus session mutes it again",
  );
}

function testReleaseOnePanel(): void {
  const ledger = new FocusMuteLedger<FakeBrowser>();
  const a = { name: "a" };
  const b = { name: "b" };
  ledger.observe("a", a, false);
  ledger.observe("b", b, false);
  // App "a" is allowed through focus mode, or its own mute ended.
  assertEquals(ledger.release("a")?.name, "a", "only that panel's browser");
  assertEquals(ledger.release("a"), null, "released once");
  assertEquals(ledger.observe("a", a, false), true, "quiet again: muted again");
  assertEquals(restored(ledger), "b,a", "the rest is still held");
}

function testUserChoiceLastsOneQuietSpell(): void {
  const ledger = new FocusMuteLedger<FakeBrowser>();
  const a = { name: "a" };
  ledger.observe("a", a, false);
  ledger.forget("a"); // the user unmuted it by hand
  assertEquals(ledger.observe("a", a, false), false, "not muted again now");
  assertEquals(ledger.release("a", a), null, "quiet ends: nothing to unmute");
  assertEquals(ledger.observe("a", a, false), true, "the next spell mutes it");
}

export function runAllTests(): void {
  const tests: TestCase[] = [
    { name: "first sight", fn: testMutesOnlyFirstSightOfUnmuted },
    { name: "reloaded browser", fn: testReloadedBrowserIsMutedAgain },
    { name: "user toggle forgotten", fn: testUserToggleIsForgotten },
    { name: "new session", fn: testNewSessionStartsFresh },
    { name: "release one panel", fn: testReleaseOnePanel },
    { name: "user choice, one spell", fn: testUserChoiceLastsOneQuietSpell },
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
    throw new Error(
      `focusMuteLedger.test.ts failures: ${failures.join(" | ")}`,
    );
  }
}
