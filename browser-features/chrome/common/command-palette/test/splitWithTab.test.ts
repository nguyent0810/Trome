// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import { isSplitWithTabAvailable } from "../multiInputCommand/split-with-tab.ts";

function fakeWindow(selected: Record<string, unknown>): Window {
  return {
    gBrowser: { selectedTab: selected, tabs: [selected] },
  } as unknown as Window;
}

const free = { label: "a", pinned: false, hidden: false, splitview: null };

function testOfferedForAFreeTab(): void {
  const pref = "browser.tabs.splitView.enabled";
  if (!Services.prefs.getBoolPref(pref, false)) return; // split view off here
  assertEquals(isSplitWithTabAvailable(fakeWindow(free)), true, "free tab");
}

function testHiddenInsideASplit(): void {
  const inSplit = { ...free, splitview: { tabs: [] } };
  assertEquals(isSplitWithTabAvailable(fakeWindow(inSplit)), false, "in split");
  const pinned = { ...free, pinned: true };
  assertEquals(isSplitWithTabAvailable(fakeWindow(pinned)), false, "pinned");
  assertEquals(
    isSplitWithTabAvailable({} as Window),
    false,
    "window without tabs",
  );
}

const tests: TestCase[] = [
  { name: "offered for a free tab", fn: testOfferedForAFreeTab },
  { name: "hidden inside a split", fn: testHiddenInsideASplit },
];

export async function runAllTests(): Promise<void> {
  await runTests("splitWithTab.test.ts", tests);
}
