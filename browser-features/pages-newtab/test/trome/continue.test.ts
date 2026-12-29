// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  pickContinue,
  relativeTime,
} from "../../src/components/TromeHome/continue.ts";
import type {
  BrowserSnapshot,
  TabSnapshot,
} from "../../src/components/TromeHome/types.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";

function tab(
  key: string,
  lastAccessed: number,
  overrides: Partial<TabSnapshot> = {},
): TabSnapshot {
  return {
    key,
    title: `Tab ${key}`,
    url: `https://example.com/${key}`,
    icon: "",
    lastAccessed,
    groupId: null,
    pinned: false,
    selected: false,
    ...overrides,
  };
}

function labels(snapshot: BrowserSnapshot, limit?: number): string {
  return pickContinue(snapshot, limit)
    .map((item) =>
      item.kind === "group"
        ? `[${item.label}·${item.tabCount}]`
        : item.title.replace("Tab ", "")
    )
    .join(" ");
}

const tests: TestCase[] = [
  {
    name: "most recently used tabs first, three at most",
    fn: () => {
      assertEquals(
        labels({
          tabs: [tab("a", 10), tab("b", 40), tab("c", 30), tab("d", 20)],
          groups: [],
        }),
        "b c d",
        "recency order",
      );
    },
  },
  {
    name: "this tab, pinned tabs and browser pages are left out",
    fn: () => {
      assertEquals(
        labels({
          tabs: [
            tab("self", Infinity, { selected: true }),
            tab("pin", 90, { pinned: true }),
            tab("home", 80, { url: "about:newtab" }),
            tab("prefs", 70, { url: "about:preferences" }),
            tab("cfg", 60, { url: "chrome://noraneko-settings/content/" }),
            tab("blank", 50, { url: "about:blank" }),
            tab("ok", 40),
          ],
          groups: [],
        }),
        "ok",
        "only the web tab",
      );
    },
  },
  {
    name: "a tab group is one item, as recent as its newest tab",
    fn: () => {
      const items = pickContinue({
        tabs: [
          tab("x", 10, { groupId: "g1" }),
          tab("y", 50, { groupId: "g1" }),
          tab("z", 30, { groupId: "g1" }),
          tab("solo", 40),
        ],
        groups: [{ id: "g1", label: "Đà Lạt tháng Giêng", color: "green" }],
      });
      assertEquals(items.length, 2, "group + tab");
      const group = items[0];
      assertEquals(group.kind, "group", "group first");
      if (group.kind === "group") {
        assertEquals(group.label, "Đà Lạt tháng Giêng", "label");
        assertEquals(group.tabCount, 3, "three tabs");
        assertEquals(group.lastAccessed, 50, "newest tab time");
        assertEquals(group.focusKey, "y", "opens its newest tab");
      }
      assertEquals(items[1].kind, "tab", "then the tab");
    },
  },
  {
    name: "a group with only this tab in it is left out",
    fn: () => {
      assertEquals(
        labels({
          tabs: [tab("self", Infinity, { selected: true, groupId: "g" })],
          groups: [{ id: "g", label: "Work", color: "blue" }],
        }),
        "",
        "nothing to continue",
      );
    },
  },
  {
    name: "limit is respected",
    fn: () => {
      assertEquals(
        labels(
          { tabs: [tab("a", 3), tab("b", 2), tab("c", 1)], groups: [] },
          2,
        ),
        "a b",
        "two",
      );
    },
  },
  {
    name: "relative time reads like people talk",
    fn: () => {
      const now = new Date(2026, 11, 29, 16, 30).getTime();
      const at = (d: number, h: number, m: number) =>
        new Date(2026, 11, d, h, m).getTime();
      const show = (then: number) => {
        const r = relativeTime(then, now);
        return `${r.unit}${r.count}`;
      };
      assertEquals(show(now - 20_000), "now0", "seconds ago");
      assertEquals(show(at(29, 16, 5)), "minutes25", "minutes");
      assertEquals(show(at(29, 14, 20)), "hours2", "hours, same day");
      assertEquals(show(at(28, 23, 50)), "yesterday1", "late yesterday");
      assertEquals(show(at(26, 9, 0)), "days3", "days");
      assertEquals(show(now + 5000), "now0", "clock skew");
      // Just past midnight, 70 minutes ago reads as "1 giờ trước", not
      // "hôm qua": people count short gaps in hours, not calendar days.
      const midnight = new Date(2026, 11, 30, 0, 40).getTime();
      const r = relativeTime(at(29, 23, 30), midnight);
      assertEquals(`${r.unit}${r.count}`, "hours1", "across midnight");
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("continue.test.ts", tests);
}
