// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  applySocialReply,
  appName,
  EMPTY_VIEW,
  needsIcons,
  parseSocialAppsReply,
  toSocialTiles,
  totalUnread,
} from "../../src/components/SocialApps/socialApps.ts";
import type { SocialAppEntry } from "../../src/components/SocialApps/types.ts";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";

function entry(overrides: Partial<SocialAppEntry> = {}): SocialAppEntry {
  return {
    id: "p1",
    url: "https://www.messenger.com/",
    title: "",
    container: "",
    loaded: false,
    keepAlive: false,
    unreadCount: 0,
    unreadDot: false,
    ...overrides,
  };
}

const tests: TestCase[] = [
  {
    name: "parse a valid reply",
    fn: () => {
      const reply = parseSocialAppsReply(JSON.stringify({
        available: true,
        apps: [entry({ id: "a", unreadCount: 3 }), entry({ id: "b" })],
      }));
      assertEquals(reply.available, true, "available");
      assertEquals(reply.apps.length, 2, "two apps");
      assertEquals(reply.apps[0].unreadCount, 3, "count kept");
    },
  },
  {
    name: "parse rejects garbage without throwing",
    fn: () => {
      for (const raw of ["", "nope", "null", "[]", '{"apps":5}']) {
        const reply = parseSocialAppsReply(raw);
        assertEquals(reply.available, false, `unavailable for ${raw}`);
        assertEquals(reply.apps.length, 0, `no apps for ${raw}`);
      }
    },
  },
  {
    name: "parse drops malformed entries and clamps counts",
    fn: () => {
      const reply = parseSocialAppsReply(JSON.stringify({
        available: true,
        apps: [
          { id: 1, url: "x" },
          null,
          entry({ id: "ok", unreadCount: -4 }),
          { ...entry({ id: "nan" }), unreadCount: "7" },
        ],
      }));
      assertEquals(reply.apps.length, 2, "two valid entries");
      assertEquals(reply.apps[0].id, "ok", "first valid");
      assertEquals(reply.apps[0].unreadCount, 0, "negative clamped");
      assertEquals(reply.apps[1].unreadCount, 0, "non-number count is 0");
    },
  },
  {
    name: "known services get their brand name",
    fn: () => {
      const cases: [string, string][] = [
        ["https://www.messenger.com/", "Messenger"],
        ["https://chat.zalo.me/", "Zalo"],
        ["https://mail.google.com/mail/u/0/", "Gmail"],
        ["https://web.whatsapp.com/", "WhatsApp"],
        ["https://web.telegram.org/a/", "Telegram"],
        ["https://www.facebook.com/", "Facebook"],
        ["https://www.facebook.com/messages/", "Messenger"],
        ["https://www.facebook.com/messages", "Messenger"],
        ["https://m.facebook.com/messages/t/1", "Messenger"],
        ["https://www.facebook.com/messagesfoo", "Facebook"],
        ["https://www.facebook.com/groups/1", "Facebook"],
        ["https://app.slack.com/client/T1", "Slack"],
        ["https://discord.com/channels/@me", "Discord"],
      ];
      for (const [url, name] of cases) {
        assertEquals(appName(entry({ url })), name, url);
      }
    },
  },
  {
    name: "unknown services use the title without its unread prefix",
    fn: () => {
      assertEquals(
        appName(entry({ url: "http://127.0.0.1:8000/", title: "(3) Test" })),
        "Test",
        "counted prefix stripped",
      );
      assertEquals(
        appName(entry({ url: "https://x.example/", title: "* general" })),
        "general",
        "dot prefix stripped",
      );
    },
  },
  {
    name: "unknown services without a title use the host",
    fn: () => {
      assertEquals(
        appName(entry({ url: "https://www.example.org/app" })),
        "example.org",
        "host without www",
      );
      assertEquals(appName(entry({ url: "not a url" })), "not a url", "raw");
    },
  },
  {
    name: "tiles keep rail order and format badges",
    fn: () => {
      const tiles = toSocialTiles(
        [
          entry({ id: "a", unreadCount: 3 }),
          entry({ id: "b", unreadCount: 250 }),
          entry({ id: "c", unreadDot: true }),
          entry({ id: "d" }),
        ],
        new Map(),
      );
      assertEquals(tiles.map((t) => t.id).join(","), "a,b,c,d", "order");
      assertEquals(tiles[0].badge, "3", "plain count");
      assertEquals(tiles[1].badge, "99+", "capped count");
      assertEquals(tiles[1].unreadCount, 250, "raw count for labels");
      assertEquals(tiles[2].badge, null, "dot has no number");
      assertEquals(tiles[2].dot, true, "dot");
      assertEquals(tiles[3].badge, null, "no unread");
      assertEquals(tiles[3].dot, false, "no dot");
    },
  },
  {
    name: "a count wins over a dot",
    fn: () => {
      const [tile] = toSocialTiles(
        [entry({ unreadCount: 2, unreadDot: true })],
        new Map(),
      );
      assertEquals(tile.badge, "2", "count");
      assertEquals(tile.dot, false, "no dot with a count");
    },
  },
  {
    name: "tile icons come from the entry, then the cache, never the network",
    fn: () => {
      const cache = new Map([["https://chat.zalo.me/", "data:image/png;x"]]);
      const tiles = toSocialTiles(
        [
          entry({ id: "a", icon: "data:image/png;own" }),
          entry({ id: "b", url: "https://chat.zalo.me/" }),
          entry({
            id: "c",
            url: "https://n.example/",
            icon: "https://n/i.png",
          }),
        ],
        cache,
      );
      assertEquals(tiles[0].icon, "data:image/png;own", "own icon");
      assertEquals(tiles[1].icon, "data:image/png;x", "cached icon");
      assertEquals(tiles[2].icon, "", "remote icon refused");
    },
  },
  {
    name: "container label passes through",
    fn: () => {
      const [tile] = toSocialTiles(
        [entry({ container: "Công việc" })],
        new Map(),
      );
      assertEquals(tile.container, "Công việc", "container");
    },
  },
  {
    name: "container that only repeats the app name is hidden",
    fn: () => {
      const [zalo, fb] = toSocialTiles(
        [
          entry({ url: "https://chat.zalo.me/", container: "Zalo" }),
          entry({ url: "https://www.facebook.com/", container: "facebook" }),
        ],
        new Map(),
      );
      assertEquals(zalo.container, "", "same as name");
      assertEquals(fb.container, "", "case-insensitive");
    },
  },
  {
    name: "total unread counts numbers only",
    fn: () => {
      assertEquals(
        totalUnread([
          entry({ unreadCount: 3 }),
          entry({ unreadCount: 4 }),
          entry({ unreadDot: true }),
        ]),
        7,
        "sum",
      );
      assertEquals(totalUnread([]), 0, "empty");
    },
  },
  {
    name: "icons are needed only for urls not yet cached",
    fn: () => {
      const cached = new Map([["https://a/", "data:a"]]);
      assert(!needsIcons([entry({ url: "https://a/" })], cached), "cached");
      assert(needsIcons([entry({ url: "https://b/" })], cached), "new url");
      assert(!needsIcons([], cached), "empty");
    },
  },
  {
    name: "a reply updates the view and caches icons it asked for",
    fn: () => {
      const { view, icons } = applySocialReply(
        EMPTY_VIEW,
        {
          available: true,
          apps: [
            entry({ id: "a", url: "https://a/", icon: "data:image/png;a" }),
            entry({ id: "b", url: "https://b/", unreadCount: 2 }),
          ],
        },
        true,
        new Map(),
      );
      assert(view.available, "available");
      assertEquals(view.tiles.length, 2, "tiles");
      assertEquals(view.total, 2, "total");
      assertEquals(icons.get("https://a/"), "data:image/png;a", "icon");
      assertEquals(icons.get("https://b/"), "", "no icon remembered");
    },
  },
  {
    name: "a reply that did not ask for icons does not cache them",
    fn: () => {
      const { icons } = applySocialReply(
        EMPTY_VIEW,
        { available: true, apps: [entry({ url: "https://c/" })] },
        false,
        new Map(),
      );
      assert(!icons.has("https://c/"), "no empty icon cached");
    },
  },
  {
    name: "no answer keeps the last good view and cache",
    fn: () => {
      const cache = new Map([["https://a/", "data:image/png;a"]]);
      const first = applySocialReply(
        EMPTY_VIEW,
        { available: true, apps: [entry({ url: "https://a/" })] },
        false,
        cache,
      );
      const { view, icons } = applySocialReply(first.view, null, true, cache);
      assert(view === first.view, "same view object");
      assert(view.available, "still shown");
      assertEquals(icons.get("https://a/"), "data:image/png;a", "cache kept");
    },
  },
  {
    name: "the input cache is not mutated",
    fn: () => {
      const cache = new Map<string, string>();
      applySocialReply(
        EMPTY_VIEW,
        { available: true, apps: [entry({ url: "https://d/" })] },
        true,
        cache,
      );
      assertEquals(cache.size, 0, "untouched");
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("socialApps.test.ts", tests);
}
