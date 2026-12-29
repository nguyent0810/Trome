// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import {
  type EntryGBrowser,
  type EntryTab,
  canSplitWithTab,
  splitCandidates,
  splitSelectedWith,
  toggleSplitView,
} from "../utils/split-entry.ts";

interface FakeSplit {
  tabs: EntryTab[];
  addTabs(tabs: EntryTab[]): void;
  unsplitTabs(trigger: string | null): void;
}

function tab(name: string, extra: Partial<EntryTab> = {}): EntryTab {
  return { label: name, pinned: false, hidden: false, splitview: null, ...extra };
}

function fakeBrowser(tabs: EntryTab[], selected: EntryTab) {
  const calls: string[] = [];
  const gBrowser: EntryGBrowser = {
    tabs,
    selectedTab: selected,
    addTabSplitView(list) {
      calls.push(`split:${list.map((t) => t.label).join("+")}`);
      const split: FakeSplit = {
        tabs: [...list],
        addTabs(more) {
          calls.push(`add:${more.map((t) => t.label).join("+")}`);
          split.tabs.push(...more);
        },
        unsplitTabs(trigger) {
          calls.push(`unsplit:${trigger}`);
          for (const t of split.tabs) t.splitview = null;
        },
      };
      for (const t of list) t.splitview = split;
      return split;
    },
    addTrustedTab(url) {
      calls.push(`open:${url}`);
      const t = tab(url);
      tabs.push(t);
      return t;
    },
  };
  return { gBrowser, calls };
}

function testCandidatesSkipUnsplittableTabs(): void {
  const a = tab("a");
  const pinned = tab("pinned", { pinned: true });
  const hidden = tab("hidden", { hidden: true });
  const inSplit = tab("inSplit", { splitview: {} });
  const b = tab("b");
  const names = splitCandidates([a, pinned, hidden, inSplit, b], a)
    .map((t) => t.label);
  assertEquals(names.join(), "b", "only free tabs other than the current one");
}

function testSplitWithChosenTab(): void {
  const a = tab("a");
  const b = tab("b");
  const { gBrowser, calls } = fakeBrowser([a, b], a);
  assertEquals(splitSelectedWith(gBrowser, b), "created", "result");
  assertEquals(calls.join(), "split:a+b", "current tab first, as Firefox does");
}

function testOnlyTwoPanesFromThisEntry(): void {
  const a = tab("a");
  const b = tab("b");
  const c = tab("c");
  const { gBrowser, calls } = fakeBrowser([a, b, c], a);
  assertEquals(canSplitWithTab(gBrowser), true, "free tab can split");
  splitSelectedWith(gBrowser, b);
  assertEquals(canSplitWithTab(gBrowser), false, "already split: no entry");
  assertEquals(splitCandidates(gBrowser.tabs, a).length, 0, "no candidates");
  assertEquals(splitSelectedWith(gBrowser, c), "in-split", "no third pane");
  assertEquals(calls.join(), "split:a+b", "nothing added");
}

function testRefusesUnsplittable(): void {
  const pinned = tab("pinned", { pinned: true });
  const b = tab("b");
  const { gBrowser, calls } = fakeBrowser([pinned, b], pinned);
  assertEquals(splitSelectedWith(gBrowser, b), "invalid", "pinned current");
  const { gBrowser: g2 } = fakeBrowser([b], b);
  assertEquals(splitSelectedWith(g2, b), "invalid", "tab with itself");
  assertEquals(calls.length, 0, "nothing happened");
}

function testToggleOpensPickerOrSeparates(): void {
  const a = tab("a");
  const { gBrowser, calls } = fakeBrowser([a], a);
  assertEquals(toggleSplitView(gBrowser), "opened", "split with a picker");
  assertEquals(
    calls.join(),
    "open:about:opentabs,split:a+about:opentabs",
    "Firefox's open-tabs picker fills the new pane",
  );
  assertEquals(gBrowser.selectedTab.label, "about:opentabs", "picker focused");
  assertEquals(toggleSplitView(gBrowser), "separated", "second press");
  assertEquals(calls.at(-1), "unsplit:menu_separate", "unsplit");
}

function testToggleOnPinnedTab(): void {
  const pinned = tab("pinned", { pinned: true });
  const { gBrowser, calls } = fakeBrowser([pinned], pinned);
  assertEquals(toggleSplitView(gBrowser), "unavailable", "pinned tab");
  assertEquals(calls.length, 0, "nothing opened");
}

const tests: TestCase[] = [
  { name: "candidates skip unsplittable tabs", fn: testCandidatesSkipUnsplittableTabs },
  { name: "split with a chosen tab", fn: testSplitWithChosenTab },
  { name: "only two panes from this entry", fn: testOnlyTwoPanesFromThisEntry },
  { name: "refuse unsplittable tabs", fn: testRefusesUnsplittable },
  { name: "toggle opens a picker or separates", fn: testToggleOpensPickerOrSeparates },
  { name: "toggle on a pinned tab", fn: testToggleOnPinnedTab },
];

export async function runAllTests(): Promise<void> {
  await runTests("splitEntry.test.ts", tests);
}
