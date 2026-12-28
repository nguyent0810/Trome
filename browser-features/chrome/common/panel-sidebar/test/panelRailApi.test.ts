// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { toRailEntry } from "../utils/panel-rail-api.ts";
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

export function runAllTests(): void {
  const tests: TestCase[] = [
    { name: "loaded entry", fn: testLoadedEntry },
    { name: "sleeping entry", fn: testSleepingEntry },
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
