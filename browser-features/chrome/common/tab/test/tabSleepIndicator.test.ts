// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * A sleeping (unloaded) tab says so: its tooltip and the accessible
 * description Firefox builds from the same text end with "Đang ngủ, bấm để
 * đánh thức", so the state does not rest on the faded look alone.
 */

import {
  countSleepingTabs,
  isTabAsleep,
  withSleepHint,
} from "../sleepIndicator/state.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

function tab(attrs: string[], selected = false) {
  return {
    selected,
    hasAttribute: (name: string) => attrs.includes(name),
  };
}

const HINT = "Đang ngủ, bấm để đánh thức";

function testPendingTabIsAsleep(): void {
  assertEquals(isTabAsleep(tab(["pending"])), true, "unloaded tab");
  assertEquals(
    isTabAsleep(tab(["pending", "discarded"])),
    true,
    "explicitly unloaded tab",
  );
  assertEquals(isTabAsleep(tab([])), false, "loaded tab");
  assertEquals(
    isTabAsleep(tab(["pending"], true)),
    false,
    "the selected tab is waking up, not asleep",
  );
}

function testCountsSleepingTabs(): void {
  assertEquals(
    countSleepingTabs([
      tab(["pending"]),
      tab([]),
      tab(["pending", "discarded"]),
      tab(["pending"], true),
    ]),
    2,
    "two background tabs are unloaded",
  );
  assertEquals(countSleepingTabs([]), 0, "no tabs");
}

function testTooltipGetsTheHint(): void {
  assertEquals(
    withSleepHint("Zalo Web", true, HINT),
    `Zalo Web\n${HINT}`,
    "asleep: the hint goes on its own line",
  );
  assertEquals(
    withSleepHint("Zalo Web", false, HINT),
    "Zalo Web",
    "awake: unchanged",
  );
  assertEquals(withSleepHint("", true, HINT), HINT, "no label: hint alone");
  assertEquals(
    withSleepHint(`Zalo Web\n${HINT}`, true, HINT),
    `Zalo Web\n${HINT}`,
    "never added twice",
  );
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "an unloaded tab is asleep", fn: testPendingTabIsAsleep },
    { name: "counts sleeping tabs", fn: testCountsSleepingTabs },
    { name: "the tooltip says the tab sleeps", fn: testTooltipGetsTheHint },
  ];
  await runTests("tabSleepIndicator.test.ts", tests);
}
