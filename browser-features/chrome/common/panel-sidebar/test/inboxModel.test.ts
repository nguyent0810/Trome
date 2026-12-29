// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  appName,
  buildInboxRows,
  EMPTY_ACTIVITY,
  inboxBadge,
  INBOX_MAX_ROWS,
  pickLatestUnread,
  trackActivity,
} from "../utils/inbox-model.ts";
import type { PanelRailEntry, UnreadState } from "../utils/type.ts";
import {
  assertEquals,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

function entry(
  id: string,
  url: string,
  unreadCount = 0,
  options: Partial<PanelRailEntry> = {},
): PanelRailEntry {
  return {
    id,
    url,
    title: "",
    container: "",
    loaded: true,
    keepAlive: false,
    unreadCount,
    unreadDot: false,
    ...options,
  };
}

function states(
  values: Record<string, [number, boolean?]>,
): Map<string, UnreadState> {
  return new Map(
    Object.entries(values).map((
      [id, [count, dot]],
    ) => [id, { count, dot: dot ?? false }]),
  );
}

function testAppName(): void {
  assertEquals(appName("https://chat.zalo.me/"), "Zalo", "catalog name");
  assertEquals(appName("https://www.example.org/x"), "example.org", "host");
  assertEquals(appName("not a url"), "not a url", "as given");
}

function testTrackActivity(): void {
  let activity = trackActivity(
    new Map(),
    states({ zalo: [2], mail: [0] }),
    EMPTY_ACTIVITY,
    100,
  );
  assertEquals(activity.unreadAt.get("zalo"), 100, "unread seen first");
  assertEquals(activity.unreadAt.has("mail"), false, "nothing unread");

  activity = trackActivity(
    states({ zalo: [2], mail: [0] }),
    states({ zalo: [2], mail: [1] }),
    activity,
    200,
  );
  assertEquals(activity.unreadAt.get("zalo"), 100, "same count: unchanged");
  assertEquals(activity.unreadAt.get("mail"), 200, "a new message");

  activity = trackActivity(
    states({ zalo: [2], mail: [1] }),
    states({ zalo: [3], slack: [0, true] }),
    activity,
    300,
  );
  assertEquals(activity.unreadAt.get("zalo"), 300, "count rose");
  assertEquals(activity.unreadAt.get("slack"), 300, "a dot appeared");
  assertEquals(activity.sleptAt.get("mail"), 300, "unloaded: asleep since");
  assertEquals(activity.unreadAt.has("mail"), false, "asleep: unknown unread");

  activity = trackActivity(
    states({ zalo: [3], slack: [0, true] }),
    states({ zalo: [0], slack: [0, true], mail: [0] }),
    activity,
    400,
  );
  assertEquals(activity.unreadAt.has("zalo"), false, "read: forgotten");
  assertEquals(activity.sleptAt.has("mail"), false, "awake again");
}

function testRows(): void {
  const entries = [
    entry("zalo", "https://chat.zalo.me/", 5, { container: "Cá nhân" }),
    entry("mess", "https://www.messenger.com/", 2),
    entry("mail", "https://mail.google.com/mail/", 0),
    entry("fb", "https://www.facebook.com/", 0, { unreadDot: true }),
    entry("wa", "https://web.whatsapp.com/", 0, { loaded: false }),
    entry("tg", "https://web.telegram.org/", 0, { loaded: false }),
  ];
  const activity = {
    unreadAt: new Map([["zalo", 300], ["mess", 500], ["fb", 100]]),
    sleptAt: new Map([["wa", 50], ["tg", 70]]),
  };
  const rows = buildInboxRows(entries, activity, { fb: 9000 }, 1000);
  assertEquals(
    rows.map((r) => r.id).join(),
    "mess,zalo,fb,tg,wa",
    "newest unread first, then sleeping apps, read apps left out",
  );
  const zalo = rows[1];
  assertEquals(zalo.name, "Zalo", "app name");
  assertEquals(zalo.account, "Cá nhân", "account");
  assertEquals(zalo.count, 5, "count");
  assertEquals(zalo.n, 1, "Alt+1");
  assertEquals(zalo.since, 300, "when it arrived");
  assertEquals(rows[2].mutedUntil, 9000, "muted until");
  assertEquals(rows[0].mutedUntil, undefined, "not muted");
  assertEquals(rows[3].asleep, true, "asleep");
  assertEquals(rows[3].since, 70, "asleep since");
  assertEquals(rows[3].n, 6, "rail position");

  const many = Array.from(
    { length: 40 },
    (_, i) => entry(`p${i}`, `https://a${i}.example/`, 1),
  );
  assertEquals(
    buildInboxRows(many, EMPTY_ACTIVITY, {}, 0).length,
    INBOX_MAX_ROWS,
    "at most 30 rows",
  );
}

function testBadgeAndJump(): void {
  const entries = [
    entry("zalo", "https://chat.zalo.me/", 5),
    entry("mess", "https://www.messenger.com/", 2),
    entry("fb", "https://www.facebook.com/", 0, { unreadDot: true }),
  ];
  const activity = {
    unreadAt: new Map([["zalo", 300], ["mess", 500], ["fb", 900]]),
    sleptAt: new Map<string, number>(),
  };
  const badge = inboxBadge(entries, { mess: null }, 1000);
  assertEquals(badge.count, 5, "muted apps are not counted");
  assertEquals(badge.dot, true, "a dot counts");
  assertEquals(
    pickLatestUnread(entries, activity, {}, 1000),
    "fb",
    "the latest activity",
  );
  assertEquals(
    pickLatestUnread(entries, activity, { fb: 2000, mess: null }, 1000),
    "zalo",
    "muted apps are skipped",
  );
  assertEquals(
    pickLatestUnread(entries, activity, { fb: 500 }, 1000),
    "fb",
    "an ended mute no longer counts",
  );
  assertEquals(
    pickLatestUnread([entry("a", "https://a.example/")], activity, {}, 0),
    null,
    "nothing unread",
  );
}

export function runAllTests(): void {
  const tests: TestCase[] = [
    { name: "app name", fn: testAppName },
    { name: "track activity", fn: testTrackActivity },
    { name: "rows", fn: testRows },
    { name: "badge and jump", fn: testBadgeAndJump },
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
    throw new Error(`inboxModel.test.ts failures: ${failures.join(" | ")}`);
  }
}
