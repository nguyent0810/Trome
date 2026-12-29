// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  applySocialReply,
  EMPTY_VIEW,
} from "../../src/components/SocialApps/socialApps.ts";
import { waitingFor } from "../../src/components/SocialApps/waiting.ts";
import type {
  SocialAppEntry,
  SocialAppsView,
} from "../../src/components/SocialApps/types.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";

function app(
  id: string,
  url: string,
  overrides: Partial<SocialAppEntry> = {},
): SocialAppEntry {
  return {
    id,
    url,
    title: "",
    container: "",
    loaded: true,
    keepAlive: false,
    unreadCount: 0,
    unreadDot: false,
    ...overrides,
  };
}

const ZALO = "https://chat.zalo.me/";
const GMAIL = "https://mail.google.com/mail/u/0/";
const MESSENGER = "https://www.messenger.com/";
const SLACK = "https://app.slack.com/client";
const TELEGRAM = "https://web.telegram.org/";

/** View after the rail answered `apps` at time `now`, folding over `prev`. */
function viewOf(
  apps: SocialAppEntry[],
  prev: SocialAppsView = EMPTY_VIEW,
  now = 0,
): SocialAppsView {
  return applySocialReply(
    prev,
    { available: true, apps },
    false,
    new Map(),
    now,
  ).view;
}

function summary(view: SocialAppsView): string[] {
  return waitingFor(view).rows.map((row) =>
    row.kind === "asleep" ? `${row.name}:asleep` : `${row.name}:${row.badge}`
  );
}

const tests: TestCase[] = [
  {
    name: "on first load, apps with the most unread come first",
    fn: () => {
      const view = viewOf([
        app("z", ZALO, { unreadCount: 2 }),
        app("g", GMAIL, { unreadCount: 4 }),
        app("m", MESSENGER, { unreadCount: 5 }),
      ]);
      assertEquals(
        summary(view).join(" "),
        "Messenger:5 Gmail:4 Zalo:2",
        "count order",
      );
    },
  },
  {
    name: "at most three apps are listed",
    fn: () => {
      const view = viewOf([
        app("z", ZALO, { unreadCount: 1 }),
        app("g", GMAIL, { unreadCount: 2 }),
        app("m", MESSENGER, { unreadCount: 3 }),
        app("t", TELEGRAM, { unreadCount: 4 }),
      ]);
      assertEquals(
        summary(view).join(" "),
        "Telegram:4 Messenger:3 Gmail:2",
        "top three",
      );
    },
  },
  {
    name: "an app that just got a new message moves to the top",
    fn: () => {
      const first = viewOf(
        [
          app("z", ZALO, { unreadCount: 1 }),
          app("m", MESSENGER, { unreadCount: 5 }),
        ],
        EMPTY_VIEW,
        1000,
      );
      const later = viewOf(
        [
          app("z", ZALO, { unreadCount: 2 }),
          app("m", MESSENGER, { unreadCount: 5 }),
        ],
        first,
        6000,
      );
      assertEquals(
        summary(later).join(" "),
        "Zalo:2 Messenger:5",
        "newest first",
      );
      const unchanged = viewOf(
        [
          app("z", ZALO, { unreadCount: 2 }),
          app("m", MESSENGER, { unreadCount: 5 }),
        ],
        later,
        11000,
      );
      assertEquals(
        summary(unchanged).join(" "),
        "Zalo:2 Messenger:5",
        "order survives a poll without changes",
      );
    },
  },
  {
    name: "reading messages does not make an app newer",
    fn: () => {
      const first = viewOf([
        app("z", ZALO, { unreadCount: 4 }),
        app("m", MESSENGER, { unreadCount: 3 }),
      ]);
      const later = viewOf(
        [
          app("z", ZALO, { unreadCount: 1 }),
          app("m", MESSENGER, { unreadCount: 3 }),
        ],
        first,
        5000,
      );
      assertEquals(summary(later).join(" "), "Messenger:3 Zalo:1", "by count");
    },
  },
  {
    name: "an unread dot counts as waiting, after counted apps",
    fn: () => {
      const view = viewOf([
        app("s", SLACK, { unreadDot: true }),
        app("z", ZALO, { unreadCount: 1 }),
      ]);
      const rows = waitingFor(view).rows;
      assertEquals(rows.length, 2, "two rows");
      assertEquals(rows[0].name, "Zalo", "count first");
      assertEquals(rows[1].kind, "unread", "dot row is unread");
      assertEquals(rows[1].kind === "unread" && rows[1].dot, true, "dot");
    },
  },
  {
    name: "sleeping apps fill free rows without a number",
    fn: () => {
      const view = viewOf([
        app("t", TELEGRAM, { loaded: false }),
        app("z", ZALO, { unreadCount: 3 }),
        app("s", SLACK, { loaded: false }),
        app("g", GMAIL, { loaded: false }),
      ]);
      const list = waitingFor(view);
      assertEquals(list.hasUnread, true, "has unread");
      assertEquals(
        summary(view).join(" "),
        "Zalo:3 Telegram:asleep Slack:asleep",
        "rail order for sleepers",
      );
    },
  },
  {
    name: "nothing unread: no unread rows, sleepers still shown",
    fn: () => {
      const quiet = waitingFor(viewOf([
        app("z", ZALO),
        app("t", TELEGRAM, { loaded: false }),
      ]));
      assertEquals(quiet.hasUnread, false, "no unread");
      assertEquals(quiet.rows.length, 1, "only the sleeper");
      assertEquals(quiet.rows[0].kind, "asleep", "asleep row");
      const empty = waitingFor(viewOf([app("z", ZALO)]));
      assertEquals(empty.rows.length, 0, "awake app without unread hidden");
    },
  },
  {
    name: "an identical reply keeps the same view object (no re-render)",
    fn: () => {
      const apps = [
        app("z", ZALO, { unreadCount: 2 }),
        app("t", TELEGRAM, { loaded: false }),
      ];
      const first = viewOf(apps, EMPTY_VIEW, 1000);
      const again = viewOf(apps.map((a) => ({ ...a })), first, 6000);
      assertEquals(again === first, true, "same object");
      const changed = viewOf(
        [
          app("z", ZALO, { unreadCount: 3 }),
          app("t", TELEGRAM, { loaded: false }),
        ],
        first,
        11000,
      );
      assertEquals(changed === first, false, "new object on change");
    },
  },
  {
    name: "an app waking up with unread is not counted as new",
    fn: () => {
      const asleep = viewOf(
        [
          app("z", ZALO, { unreadCount: 1 }),
          app("m", MESSENGER, { loaded: false }),
        ],
        EMPTY_VIEW,
        1000,
      );
      const awake = viewOf(
        [
          app("z", ZALO, { unreadCount: 1 }),
          app("m", MESSENGER, { unreadCount: 5 }),
        ],
        asleep,
        6000,
      );
      assertEquals(awake.changedAt.get("m"), 0, "waking is not growth");
      assertEquals(summary(awake).join(" "), "Messenger:5 Zalo:1", "by count");
      const grew = viewOf(
        [
          app("z", ZALO, { unreadCount: 1 }),
          app("m", MESSENGER, { unreadCount: 6 }),
        ],
        awake,
        11000,
      );
      assertEquals(grew.changedAt.get("m"), 11000, "growth once awake");
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("waiting.test.ts", tests);
}
