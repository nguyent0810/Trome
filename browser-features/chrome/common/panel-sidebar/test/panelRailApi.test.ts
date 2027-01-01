// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  nthWebPanelId,
  panelsToSleep,
  toRailEntry,
  unreadChanges,
} from "../utils/panel-rail-api.ts";
import type { Panel } from "../utils/type.ts";
import {
  assertEquals,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

const panel: Panel = {
  id: "social-zalo",
  type: "web",
  url: "https://chat.zalo.me/",
  width: 520,
  icon: undefined,
  userContextId: 8,
  zoomLevel: undefined,
  userAgent: false,
  extensionId: undefined,
  keepAlive: true,
};

function testLoadedEntry(): void {
  const entry = toRailEntry(
    panel,
    { title: "(3) Zalo", unread: { count: 3, dot: false } },
    "Zalo",
  );
  assertEquals(entry.loaded, true, "loaded");
  assertEquals(entry.unreadCount, 3, "count");
  assertEquals(entry.title, "(3) Zalo", "title");
  assertEquals(entry.container, "Zalo", "container");
  assertEquals(entry.keepAlive, true, "keepAlive");
}

function testSleepingEntry(): void {
  const entry = toRailEntry({ ...panel, keepAlive: undefined }, null, "");
  assertEquals(entry.loaded, false, "not loaded");
  assertEquals(entry.unreadCount, 0, "no count while asleep");
  assertEquals(entry.unreadDot, false, "no dot while asleep");
  assertEquals(entry.keepAlive, false, "missing keepAlive is false");
}

function testFocusModeHidesUnread(): void {
  const entry = toRailEntry(
    panel,
    { title: "(3) Zalo", unread: { count: 3, dot: true } },
    "Zalo",
    true,
  );
  assertEquals(entry.unreadCount, 0, "no count in focus mode");
  assertEquals(entry.unreadDot, false, "no dot in focus mode");
  assertEquals(entry.loaded, true, "still loaded");
}

function testNthWebPanel(): void {
  const panels: Panel[] = [
    { ...panel, id: "notes", type: "static", url: "notes-sidebar" },
    { ...panel, id: "one" },
    { ...panel, id: "ext", type: "extension", url: undefined },
    { ...panel, id: "two" },
  ];
  assertEquals(nthWebPanelId(panels, 1), "one", "first web panel");
  assertEquals(nthWebPanelId(panels, 2), "two", "skips other panel types");
  assertEquals(nthWebPanelId(panels, 3), null, "past the end");
  assertEquals(nthWebPanelId(panels, 0), null, "zero is not a position");
}

function testPanelsToSleep(): void {
  const panels: Panel[] = [
    { ...panel, id: "kept", keepAlive: true },
    { ...panel, id: "shown", keepAlive: false },
    { ...panel, id: "idle", keepAlive: false },
    { ...panel, id: "asleep", keepAlive: false },
    { ...panel, id: "notes", type: "static", url: "notes-sidebar" },
  ];
  const loaded = new Set(["kept", "shown", "idle", "notes"]);
  assertEquals(
    panelsToSleep(panels, "shown", (id) => loaded.has(id)).join(),
    "idle",
    "only loaded, hidden web panels without keepAlive",
  );
  assertEquals(
    panelsToSleep(panels, null, (id) => loaded.has(id)).join(),
    "shown,idle",
    "nothing shown",
  );
  assertEquals(
    panelsToSleep(panels, "shown", (id) => loaded.has(id), {
      includeKept: true,
    }).join(),
    "kept,idle",
    "sleeping chat apps too takes kept panels, never the shown one",
  );
}

/**
 * index.ts must hand installPanelRailApi an unload callback, or the palette
 * never offers "Sleep all apps". Checked on the test window's live rail.
 */
function testSleepAllIsWired(): void {
  const win = window as Window & {
    floorpPanelSidebarSnapshot?: unknown;
    floorpPanelSidebarSleepAll?: unknown;
  };
  assertEquals(
    typeof win.floorpPanelSidebarSnapshot,
    "function",
    "the sidebar rail API is installed on the browser window",
  );
  assertEquals(
    typeof win.floorpPanelSidebarSleepAll,
    "function",
    "sleep all is published",
  );
  assertEquals(
    typeof (win as Window & { floorpPanelSidebarSleepAllChats?: unknown })
      .floorpPanelSidebarSleepAllChats,
    "function",
    "sleeping chat apps is published",
  );
}

function testUnreadChanges(): void {
  const live = (count: number, dot = false) => ({
    title: "",
    unread: { count, dot },
  });
  const previous = new Map([
    ["same", live(2)],
    ["more", live(1)],
    ["cleared", live(4)],
    ["asleep", live(5)],
  ]);
  const next = new Map([
    ["same", live(2)],
    ["more", live(3)],
    ["cleared", live(0)],
    ["new-quiet", live(0)],
    ["new-dot", live(0, true)],
  ]);
  assertEquals(
    JSON.stringify(unreadChanges(previous, next)),
    JSON.stringify([
      { id: "more", unreadCount: 3, unreadDot: false },
      { id: "cleared", unreadCount: 0, unreadDot: false },
      { id: "new-dot", unreadCount: 0, unreadDot: true },
    ]),
    "changed counts and dots; a sleeping app or a quiet new one is not",
  );
}

/** The functions the local OS API (/trome routes) needs are published. */
function testOsApiFunctionsAreWired(): void {
  const win = window as unknown as Record<string, unknown>;
  for (
    const name of [
      "floorpPanelSidebarAppDetails",
      "floorpPanelSidebarContentBrowser",
      "floorpPanelSidebarLoad",
      "floorpPanelSidebarSleep",
    ]
  ) {
    assertEquals(typeof win[name], "function", `${name} is published`);
  }
}

export function runAllTests(): void {
  const tests: TestCase[] = [
    { name: "loaded entry", fn: testLoadedEntry },
    { name: "sleeping entry", fn: testSleepingEntry },
    { name: "focus mode hides unread", fn: testFocusModeHidesUnread },
    { name: "nth web panel", fn: testNthWebPanel },
    { name: "panels to sleep", fn: testPanelsToSleep },
    { name: "sleep all is wired", fn: testSleepAllIsWired },
    { name: "unread changes", fn: testUnreadChanges },
    { name: "OS API functions are wired", fn: testOsApiFunctionsAreWired },
  ];
  const failures: string[] = [];
  for (const test of tests) {
    try {
      test.fn();
    } catch (error) {
      failures.push(
        `${test.name}: ${error instanceof Error ? error.message : error}`,
      );
    }
  }
  if (failures.length > 0) {
    throw new Error(`panelRailApi.test.ts failures: ${failures.join(" | ")}`);
  }
}
