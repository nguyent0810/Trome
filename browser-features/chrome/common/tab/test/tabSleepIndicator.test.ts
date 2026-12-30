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
  previewHint,
  withSleepHint,
} from "../sleepIndicator/state.ts";
import sleepStyle from "../sleepIndicator/style.css?raw";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

function tab(attrs: string[], selected = false) {
  return {
    selected,
    localName: "tab",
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

/**
 * Firefox's hover preview replaces the tooltip on hover, so the preview
 * panel carries the hint for the tab it is anchored to.
 */
function testPreviewHint(): void {
  assertEquals(previewHint(tab(["pending"]), HINT), HINT, "asleep anchor");
  assertEquals(previewHint(tab([]), HINT), "", "awake anchor");
  assertEquals(previewHint(null, HINT), "", "no anchor");
  assertEquals(
    previewHint({ hasAttribute: () => true, localName: "tab-group" }, HINT),
    "",
    "only tabs",
  );
}

/** Only the favicon fades: the label keeps its full text contrast. */
function testOnlyTheIconFades(): void {
  const css = sleepStyle.replace(/\s+/g, " ");
  assert(css.includes("opacity: 0.55"), "the icon fades to 55 %");
  assert(
    !css.includes(".tab-label-container"),
    "the label is not faded, so tab text keeps AA contrast",
  );
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "an unloaded tab is asleep", fn: testPendingTabIsAsleep },
    { name: "counts sleeping tabs", fn: testCountsSleepingTabs },
    { name: "the tooltip says the tab sleeps", fn: testTooltipGetsTheHint },
    { name: "the hover preview says the tab sleeps", fn: testPreviewHint },
    { name: "only the icon fades", fn: testOnlyTheIconFades },
  ];
  await runTests("tabSleepIndicator.test.ts", tests);
}
