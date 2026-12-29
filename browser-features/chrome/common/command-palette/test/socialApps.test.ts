// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import {
  appName,
  buildAppCommands,
  buildSocialActions,
  buildSocialGroup,
  foldDiacritics,
  isAppCommand,
  pickUnreadApp,
  rankApps,
  SOCIAL_CATEGORY,
  type SocialRailApi,
  type SocialStrings,
} from "../social/social-apps.ts";
import type { PanelRailEntry } from "../../panel-sidebar/utils/type.ts";

const strings: SocialStrings = {
  appDescription: (account, asleep) => asleep ? `${account} · asleep` : account,
  jumpToUnread: "Jump to unread messages",
  jumpToUnreadTarget: (name, count) => `${name} · ${count}`,
  noUnread: "No unread messages",
  toggleFocus: "Toggle Focus mode",
  toggleFocusDescription: "Hide badges and mute apps",
  addAccount: "Add an account for…",
  addAccountDescription: "Sign in to a second account",
  addAccountStepLabel: "Choose an app",
  addAccountStepPlaceholder: "Choose an app...",
  openCatalog: "Open the app catalog",
  openCatalogDescription: "Add popular apps",
  sleepAll: "Put all apps to sleep",
  sleepAllDescription: "Free memory",
  sleepChats: "Put chat apps to sleep too",
  sleepChatsDescription: "No notifications until reopened",
  sleepChatsConfirmLabel: "Put chat apps to sleep?",
  sleepChatsConfirmPlaceholder: "Chat apps stop notifying...",
  sleepChatsConfirmYes: "Yes, put them to sleep",
  sleepChatsConfirmNo: "Cancel",
};

function entry(
  partial: Partial<PanelRailEntry> & { id: string },
): PanelRailEntry {
  return {
    url: "https://example.com/",
    title: "",
    container: "",
    loaded: true,
    keepAlive: false,
    unreadCount: 0,
    unreadDot: false,
    ...partial,
  };
}

const zalo = entry({
  id: "social-zalo",
  url: "https://chat.zalo.me/",
  container: "Zalo",
  unreadCount: 2,
});
const zalo2 = entry({
  id: "zalo-2",
  url: "https://chat.zalo.me/",
  container: "Zalo 2",
});
const messenger = entry({
  id: "social-messenger",
  url: "https://www.messenger.com/",
  container: "Facebook",
  unreadCount: 7,
});
const gmail = entry({
  id: "social-gmail",
  url: "https://mail.google.com/mail/",
  container: "Google",
  unreadDot: true,
  loaded: false,
});
const custom = entry({ id: "custom", url: "https://www.example.org/app" });

const rail = [zalo, zalo2, messenger, gmail, custom];

function ids(items: { id: string }[]): string[] {
  return items.map((item) => item.id);
}

function fakeApi(
  entries: PanelRailEntry[],
  calls: string[],
  extra: Partial<SocialRailApi> = {},
): SocialRailApi {
  return {
    snapshot: () => entries,
    open: (id) => {
      calls.push(`open:${id}`);
      return true;
    },
    ...extra,
  };
}

const rawTests: TestCase[] = [
  {
    name: "appName uses the catalog name, else the host without www",
    fn() {
      assertEquals(appName(zalo), "Zalo", "catalog host");
      assertEquals(appName(messenger), "Messenger", "www catalog host");
      assertEquals(appName(custom), "example.org", "unknown host");
      assertEquals(
        appName(entry({ id: "x", url: "not a url" })),
        "not a url",
        "bad url",
      );
    },
  },
  {
    name: "app commands name the account only to tell two accounts apart",
    fn() {
      const commands = buildAppCommands(
        [zalo, zalo2, gmail],
        () => {},
        strings,
      );
      assertEquals(commands[0].label, "Zalo", "preset container hidden");
      assertEquals(commands[1].label, "Zalo · Zalo 2", "second account shown");
      assertEquals(commands[2].label, "Gmail", "single account: name only");
      assertEquals(commands[2].description, "Google · asleep", "sleeping app");
      assertEquals(commands[0].category, SOCIAL_CATEGORY, "category");
      assert(isAppCommand(commands[0].id), "app command id");
      assert(!isAppCommand("floorp-open-settings"), "other ids are not apps");
    },
  },
  {
    name: "app commands carry unread badges and search terms",
    fn() {
      const [z, , g] = buildAppCommands(
        [zalo, zalo2, gmail],
        () => {},
        strings,
      );
      assertEquals(z.badge?.count, 2, "count badge");
      assertEquals(g.badge?.dot, true, "dot badge");
      assert(z.keywords.includes("chat.zalo.me"), "host keyword");
      assert(z.keywords.includes("Zalo"), "container keyword");
    },
  },
  {
    name: "executing an app command opens its panel",
    fn() {
      const opened: string[] = [];
      const [z] = buildAppCommands([zalo], (id) => opened.push(id), strings);
      z.fn(globalThis as unknown as Window);
      assertEquals(opened.join(), "social-zalo", "opened");
    },
  },
  {
    name: "browsing lists apps with unread messages first, then rail order",
    fn() {
      const commands = buildAppCommands(rail, () => {}, strings);
      assertEquals(
        ids(rankApps("", commands, "browse")).join(),
        [
          "__app__social-messenger",
          "__app__social-zalo",
          "__app__social-gmail",
          "__app__zalo-2",
          "__app__custom",
        ].join(),
        "messenger (7), zalo (2), gmail (dot), then the rest",
      );
    },
  },
  {
    name: "searching apps matches name, URL and account",
    fn() {
      const commands = buildAppCommands(rail, () => {}, strings);
      assertEquals(
        ids(rankApps("zalo", commands, "browse")).join(),
        "__app__social-zalo,__app__zalo-2",
        "by name, unread first among equals",
      );
      assertEquals(
        ids(rankApps("example", commands, "browse")).join(),
        "__app__custom",
        "by URL",
      );
      assertEquals(
        ids(rankApps("google", commands, "browse")).join(),
        "__app__social-gmail",
        "by account",
      );
    },
  },
  {
    name: "unprefixed queries match app names only, from two letters",
    fn() {
      const busy = [
        entry({
          id: "fb",
          url: "https://www.facebook.com/",
          title: "(2) Facebook - Tin nhắn",
          container: "Facebook",
        }),
        entry({
          id: "gm",
          url: "https://mail.google.com/mail/u/0/#inbox",
          title: "Inbox (3) - someone@gmail.com - Gmail",
          container: "Google",
        }),
        entry({
          id: "tg",
          url: "https://web.telegram.org/a/",
          title: "Telegram Web",
          container: "Telegram",
        }),
      ];
      const apps = buildAppCommands(busy, () => {}, strings);
      for (const query of ["t", "co", "om", "inbox", "google", "mail.g"]) {
        assertEquals(
          buildSocialGroup(query, apps, [], { limit: 5 }).length,
          0,
          `"${query}" pins nothing`,
        );
      }
      assertEquals(
        ids(buildSocialGroup("gm", apps, [], { limit: 5 })).join(),
        "__app__gm",
        "two letters of a name",
      );
      assertEquals(
        ids(buildSocialGroup("tele", apps, [], { limit: 5 })).join(),
        "__app__tg",
        "start of a name",
      );
      assertEquals(
        rankApps("inbox", apps, "browse").length,
        1,
        "@a still matches the page title",
      );
    },
  },
  {
    name: "global search drops loose subsequence matches that browse keeps",
    fn() {
      const commands = buildAppCommands(rail, () => {}, strings);
      assertEquals(
        rankApps("zl", commands, "browse").length,
        2,
        "browse keeps",
      );
      assertEquals(
        rankApps("zl", commands, "global").length,
        0,
        "global drops",
      );
    },
  },
  {
    name: "pickUnreadApp prefers the most unread, then a dot, else none",
    fn() {
      assertEquals(pickUnreadApp(rail), "social-messenger", "max count");
      assertEquals(
        pickUnreadApp([zalo2, gmail, custom]),
        "social-gmail",
        "dot when no counts",
      );
      assertEquals(pickUnreadApp([zalo2, custom]), null, "nothing unread");
      assertEquals(
        pickUnreadApp([{ ...zalo, unreadCount: 7 }, messenger]),
        "social-zalo",
        "ties keep rail order",
      );
    },
  },
  {
    name: "actions appear only when the rail offers them",
    fn() {
      const bare = buildSocialActions(fakeApi(rail, []), strings);
      assertEquals(
        ids(bare).join(),
        "trome-jump-to-unread",
        "only jump without optional APIs",
      );
      const full = buildSocialActions(
        fakeApi(rail, [], {
          toggleFocusMode: () => {},
          addAccount: () => true,
          showCatalog: () => {},
          sleepAll: () => 0,
          sleepAllChats: () => 0,
        }),
        strings,
      );
      assertEquals(
        ids(full).join(),
        [
          "trome-jump-to-unread",
          "trome-toggle-focus-mode",
          "trome-add-account",
          "trome-open-app-catalog",
          "trome-sleep-all-apps",
          "trome-sleep-chat-apps",
        ].join(),
        "all actions",
      );
      for (const action of full) {
        assert(
          action.iconUrl?.startsWith("chrome://"),
          `${action.id} has a built-in icon`,
        );
        assertEquals(action.category, SOCIAL_CATEGORY, `${action.id} category`);
      }
    },
  },
  {
    name: "jump to unread opens the busiest app and names it",
    fn() {
      const calls: string[] = [];
      const [jump] = buildSocialActions(fakeApi(rail, calls), strings);
      assertEquals(jump.description, "Messenger · 7", "description");
      jump.fn(globalThis as unknown as Window);
      assertEquals(calls.join(), "open:social-messenger", "opened");

      const [idle] = buildSocialActions(fakeApi([zalo2], calls), strings);
      assertEquals(idle.description, "No unread messages", "nothing unread");
    },
  },
  {
    name: "add account asks for an app, then adds an account for it",
    async fn() {
      const calls: string[] = [];
      const actions = buildSocialActions(
        fakeApi(rail, calls, {
          addAccount: (id) => {
            calls.push(`add:${id}`);
            return true;
          },
        }),
        strings,
      );
      const add = actions.find((a) => a.id === "trome-add-account");
      assert(add?.steps?.[0]?.choicesLoader, "has an app step");
      const loaded = await add.steps[0].choicesLoader(
        globalThis as unknown as Window,
        {},
      );
      const choices = Array.isArray(loaded) ? loaded : loaded.choices;
      assertEquals(choices[0].value, "social-zalo", "first choice");
      assertEquals(choices[1].label, "Zalo · Zalo 2", "labelled like apps");
      add.fn(globalThis as unknown as Window, { app: "zalo-2" });
      assertEquals(calls.join(), "add:zalo-2", "added");
    },
  },
  {
    name: "sleeping chat apps asks first and sleeps only on yes",
    fn() {
      const calls: string[] = [];
      const actions = buildSocialActions(
        fakeApi(rail, calls, {
          sleepAllChats: () => {
            calls.push("sleep-chats");
            return 2;
          },
        }),
        strings,
      );
      const sleep = actions.find((a) => a.id === "trome-sleep-chat-apps");
      assert(sleep, "offered when the rail can do it");
      const step = sleep.steps?.[0];
      assert(step?.choices, "asks with a yes/no step");
      assertEquals(step.label, "Put chat apps to sleep?", "question");
      assertEquals(
        step.choices.map((c) => c.label).join(),
        "Cancel,Yes, put them to sleep",
        "the safe answer comes first",
      );
      const yes = step.choices.find((c) => c.label.startsWith("Yes"))!;
      const no = step.choices.find((c) => c.label === "Cancel")!;
      sleep.fn(globalThis as unknown as Window, { confirm: no.value });
      sleep.fn(globalThis as unknown as Window, {});
      assertEquals(calls.join(), "", "cancel or no answer sleeps nothing");
      sleep.fn(globalThis as unknown as Window, { confirm: yes.value });
      assertEquals(calls.join(), "sleep-chats", "yes sleeps chat apps");
      assert(
        !buildSocialActions(fakeApi(rail, []), strings).some((a) =>
          a.id === "trome-sleep-chat-apps"
        ),
        "hidden without the rail API",
      );
    },
  },
  {
    name: "action keywords match Vietnamese typed without diacritics",
    fn() {
      assertEquals(
        foldDiacritics("Nhảy tới tin chưa đọc"),
        "Nhay toi tin chua doc",
        "fold",
      );
      assertEquals(foldDiacritics("Đặt"), "Dat", "đ");
      const [jump] = buildSocialActions(
        fakeApi(rail, []),
        { ...strings, jumpToUnread: "Nhảy tới tin chưa đọc" },
      );
      assert(jump.keywords.includes("Nhay toi tin chua doc"), "folded label");
    },
  },
  {
    name: "empty query group: jump action, then apps with unread messages",
    fn() {
      const apps = buildAppCommands(rail, () => {}, strings);
      const actions = buildSocialActions(fakeApi(rail, []), strings);
      assertEquals(
        ids(buildSocialGroup("", apps, actions, { limit: 5 })).join(),
        [
          "trome-jump-to-unread",
          "__app__social-messenger",
          "__app__social-zalo",
          "__app__social-gmail",
        ].join(),
        "only unread apps",
      );
      const quiet = buildAppCommands([zalo2, custom], () => {}, strings);
      assertEquals(
        buildSocialGroup("", quiet, actions, { limit: 5 }).length,
        0,
        "nothing to show when all is read",
      );
    },
  },
  {
    name:
      "query group mixes apps and actions by score, capped and deduplicated",
    fn() {
      const apps = buildAppCommands(rail, () => {}, strings);
      const actions = buildSocialActions(
        fakeApi(rail, [], { toggleFocusMode: () => {} }),
        strings,
      );
      assertEquals(
        ids(buildSocialGroup("zalo", apps, actions, { limit: 1 })).join(),
        "__app__social-zalo",
        "capped",
      );
      assertEquals(
        ids(buildSocialGroup("focus", apps, actions, { limit: 5 })).join(),
        "trome-toggle-focus-mode",
        "action by label",
      );
      assertEquals(
        ids(buildSocialGroup("unread", apps, actions, { limit: 5 })).join(),
        "trome-jump-to-unread",
        "action by keyword",
      );
      const catalog = buildSocialActions(
        fakeApi(rail, [], { showCatalog: () => {} }),
        { ...strings, openCatalogDescription: "Add Zalo and other apps" },
      );
      assert(
        !buildSocialGroup("zalo", apps, catalog, { limit: 5 }).some((c) =>
          c.id === "trome-open-app-catalog"
        ),
        "a description-only match stays out of the global group",
      );
      assertEquals(
        ids(
          buildSocialGroup("zalo", apps, actions, {
            limit: 5,
            excludeIds: new Set(["__app__social-zalo"]),
          }),
        ).join(),
        "__app__zalo-2",
        "skips ids shown elsewhere",
      );
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("socialApps.test.ts", rawTests);
}
