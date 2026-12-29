// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  CLEAR_UNREAD_AFTER_MS,
  formatBadge,
  hasUnread,
  parseUnreadFromTitle,
  settleUnread,
  totalUnread,
} from "../utils/unread-badge.ts";
import {
  assertEquals,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

function count(title: string): string {
  const state = parseUnreadFromTitle(title);
  return state.dot ? "dot" : String(state.count);
}

function testServiceTitles(): void {
  const cases: [string, string][] = [
    ["(3) Messenger", "3"],
    ["(12) Facebook", "12"],
    ["(5) WhatsApp", "5"],
    ["Inbox (1,234) - me@example.com - Gmail", "1234"],
    ["Hộp thư đến (7) - me@example.com - Gmail", "7"],
    ["(99+) Telegram Web", "99"],
    ["* general - Acme - Slack", "dot"],
    ["! random - Acme - Slack", "dot"],
    ["\u2022 Discord", "dot"],
  ];
  for (const [title, expected] of cases) {
    assertEquals(count(title), expected, title);
  }
}

function testNoUnread(): void {
  const cases = [
    "",
    "Messenger",
    "Zalo Web",
    "Inbox - me@example.com - Gmail",
    "Report (2024) - Docs",
    "Release (v2) notes",
    "(0) Messenger",
    "general - Acme - Slack",
    "*bold* text",
    "Copy of report (1) - Google Docs",
    "Q3 (2) plan - Notion",
    "Results (25)",
  ];
  for (const title of cases) {
    assertEquals(count(title), "0", `no unread in "${title}"`);
  }
  assertEquals(count(null as unknown as string), "0", "null title");
}

function testFormatBadge(): void {
  assertEquals(formatBadge({ count: 0, dot: false }), "", "nothing");
  assertEquals(formatBadge({ count: 0, dot: true }), "\u2022", "dot");
  assertEquals(formatBadge({ count: 7, dot: true }), "7", "count wins");
  assertEquals(formatBadge({ count: 100, dot: false }), "99+", "cap");
}

function testTotals(): void {
  const total = totalUnread([
    { count: 2, dot: false },
    { count: 0, dot: true },
    { count: 5, dot: false },
  ]);
  assertEquals(total.count, 7, "counts add up");
  assertEquals(total.dot, true, "dot carries");
  assertEquals(hasUnread(totalUnread([])), false, "empty has none");
}

function testSettleUnread(): void {
  const one = { count: 1, dot: false };
  const none = { count: 0, dot: false };
  const wait = CLEAR_UNREAD_AFTER_MS;
  let step = settleUnread(none, one, null, 0);
  assertEquals(step.unread.count, 1, "a count shows at once");
  step = settleUnread(step.unread, none, step.emptySince, 1000);
  assertEquals(step.unread.count, 1, "an empty title keeps the badge");
  assertEquals(step.emptySince, 1000, "and remembers when it went empty");
  step = settleUnread(step.unread, none, step.emptySince, 1050);
  assertEquals(
    step.unread.count,
    1,
    "two title changes 50 ms apart do not clear it",
  );
  step = settleUnread(step.unread, one, step.emptySince, 1500);
  assertEquals(step.emptySince, null, "a count resets the wait");
  step = settleUnread(step.unread, none, step.emptySince, 2000);
  step = settleUnread(step.unread, none, step.emptySince, 2000 + wait - 1);
  assertEquals(step.unread.count, 1, "not before the wait is over");
  step = settleUnread(step.unread, none, step.emptySince, 2000 + wait);
  assertEquals(step.unread.count, 0, "empty for the whole wait clears it");
  assertEquals(step.emptySince, null, "nothing left to wait for");
}

export function runAllTests(): void {
  const tests: TestCase[] = [
    { name: "service titles", fn: testServiceTitles },
    { name: "titles without unread", fn: testNoUnread },
    { name: "format badge", fn: testFormatBadge },
    { name: "totals", fn: testTotals },
    { name: "settle unread", fn: testSettleUnread },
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
    throw new Error(`unreadBadge.test.ts failures: ${failures.join(" | ")}`);
  }
}
