// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assert,
  assertEquals,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import {
  buildAppCommands,
  buildSocialActions,
  buildSocialGroup,
  END_FOCUS_ID,
  JUMP_TO_UNREAD_ID,
  MUTE_APP_ID,
  OPEN_INBOX_ID,
  type SocialRailApi,
  type SocialStrings,
} from "../social/social-apps.ts";
import type { SocialInboxStrings } from "../types.ts";
import type { PanelRailEntry } from "../../panel-sidebar/utils/type.ts";

const inbox: SocialInboxStrings = {
  openInbox: "Open the Inbox",
  openInboxDescription: "Every app waiting for you",
  jumpLatest: "Jump to the latest unread message",
  jumpLatestDescription: "Opens the app that got a message last",
  focusFor: (minutes) => `Bật Tĩnh ${minutes} phút`,
  focusForDescription: "Hide badges, mute apps",
  endFocus: "End Focus",
  endFocusDescription: "Show badges again",
  muteApp: "Mute an app…",
  muteAppDescription: "For an hour, until morning or until unmuted",
  muteStepApp: "App",
  muteStepAppPlaceholder: "Choose an app",
  muteStepDuration: "For how long",
  muteStepDurationPlaceholder: "Choose",
  muteHour: "1 hour",
  muteMorning: "Until 7:00 tomorrow",
  muteForever: "Until I unmute",
  unmute: "Unmute",
};

const strings = {
  appDescription: (account: string) => account,
  jumpToUnread: "Jump to unread messages",
  jumpToUnreadTarget: (name: string) => name,
  noUnread: "No unread messages",
  toggleFocus: "Toggle Focus",
  toggleFocusDescription: "",
  addAccount: "",
  addAccountDescription: "",
  addAccountStepLabel: "",
  addAccountStepPlaceholder: "",
  openCatalog: "",
  openCatalogDescription: "",
  sleepAll: "",
  sleepAllDescription: "",
  sleepChats: "",
  sleepChatsDescription: "",
  sleepChatsConfirmLabel: "",
  sleepChatsConfirmPlaceholder: "",
  sleepChatsConfirmYes: "",
  sleepChatsConfirmNo: "",
  inbox,
} satisfies SocialStrings;

function entry(id: string, unreadCount = 0): PanelRailEntry {
  return {
    id,
    url: `https://${id}.example/`,
    title: "",
    container: "",
    loaded: true,
    keepAlive: false,
    unreadCount,
    unreadDot: false,
  };
}

function rail(calls: string[], focus = false): SocialRailApi {
  return {
    snapshot: () => [entry("zalo", 3), entry("mail")],
    open: (id) => {
      calls.push(`open:${id}`);
      return true;
    },
    toggleFocusMode: () => calls.push("toggle"),
    openInbox: () => calls.push("inbox"),
    jumpToLatestUnread: () => {
      calls.push("latest");
      return true;
    },
    isFocusMode: () => focus,
    startFocus: (minutes) => calls.push(`focus:${minutes}`),
    stopFocus: () => calls.push("stop"),
    muteApp: (id, duration) => {
      calls.push(`mute:${id}:${duration}`);
      return true;
    },
    unmuteApp: (id) => {
      calls.push(`unmute:${id}`);
      return true;
    },
  };
}

const win = {} as Window;

function byId(commands: ReturnType<typeof buildSocialActions>, id: string) {
  const command = commands.find((c) => c.id === id);
  if (!command) throw new Error(`missing ${id}`);
  return command;
}

function testJumpGoesToLatest(): void {
  const calls: string[] = [];
  const actions = buildSocialActions(rail(calls), strings);
  const jump = byId(actions, JUMP_TO_UNREAD_ID);
  assertEquals(jump.label, inbox.jumpLatest, "named for the latest message");
  assertEquals(
    jump.shortcutActionId,
    "trome-jump-to-latest-unread",
    "shows Alt+U",
  );
  jump.fn(win);
  assertEquals(calls.join(), "latest", "the rail picks the latest app");
}

function testInboxAndFocus(): void {
  const calls: string[] = [];
  const actions = buildSocialActions(rail(calls), strings);
  byId(actions, OPEN_INBOX_ID).fn(win);
  const labels = actions.map((a) => a.label);
  for (const minutes of [25, 45, 90]) {
    assert(labels.includes(inbox.focusFor(minutes)), `${minutes} minutes`);
  }
  actions.find((a) => a.label === inbox.focusFor(45))!.fn(win);
  assertEquals(calls.join(), "inbox,focus:45", "Inbox, then 45 minutes");
  assert(
    actions.every((a) => !a.keywords.length || a.keywords.every(Boolean)),
    "keywords are set",
  );
  assert(
    actions.some((a) => a.keywords.includes("Bat Tinh 45 phut")),
    "found without diacritics",
  );

  const during = buildSocialActions(rail(calls, true), strings);
  assert(
    !during.some((a) => a.label === inbox.focusFor(25)),
    "no durations while on",
  );
  byId(during, END_FOCUS_ID).fn(win);
  assertEquals(calls.at(-1), "stop", "ends focus mode");
}

async function testMuteSteps(): Promise<void> {
  const calls: string[] = [];
  const mute = byId(buildSocialActions(rail(calls), strings), MUTE_APP_ID);
  const [appStep, durationStep] = mute.steps ?? [];
  const apps = await appStep.choicesLoader!(win, {});
  const appChoices = Array.isArray(apps) ? apps : apps.choices;
  assertEquals(
    appChoices.map((c) => c.value).join(),
    "zalo,mail",
    "every app on the rail",
  );
  assertEquals(
    (durationStep.choices ?? []).map((c) => c.value).join(),
    "hour,morning,forever,unmute",
    "three durations, or unmute",
  );
  mute.fn(win, { app: "zalo", duration: "morning" });
  mute.fn(win, { app: "zalo", duration: "unmute" });
  assertEquals(calls.join(), "mute:zalo:morning,unmute:zalo", "rail called");
}

function testAppsShowTheirKey(): void {
  const many = Array.from({ length: 10 }, (_, i) => entry(`a${i}`));
  const commands = buildAppCommands(many, () => {}, strings);
  assertEquals(
    commands[0].shortcutActionId,
    "floorp-open-web-panel-1",
    "first app: Alt+1",
  );
  assertEquals(
    commands[8].shortcutActionId,
    "floorp-open-web-panel-9",
    "ninth: Alt+9",
  );
  assertEquals(commands[9].shortcutActionId, undefined, "tenth: no key");
}

function testEmptyQueryShowsThreeApps(): void {
  const entries = [1, 2, 3, 4, 5].map((n) => entry(`u${n}`, n));
  const apps = buildAppCommands(entries, () => {}, strings);
  const actions = buildSocialActions(rail([]), strings);
  const group = buildSocialGroup("", apps, actions, { limit: 9, maxApps: 3 });
  assertEquals(
    group.map((c) => c.id).join(),
    `${JUMP_TO_UNREAD_ID},__app__u5,__app__u4,__app__u3`,
    "jump, then the three apps with most unread",
  );
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "jump goes to latest", fn: testJumpGoesToLatest },
    { name: "inbox and focus", fn: testInboxAndFocus },
    { name: "mute steps", fn: testMuteSteps },
    { name: "apps show their key", fn: testAppsShowTheirKey },
    { name: "empty query: three apps", fn: testEmptyQueryShowsThreeApps },
  ];
  const failures: string[] = [];
  for (const test of tests) {
    try {
      await test.fn();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${test.name}: ${message}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`socialInbox.test.ts failures: ${failures.join(" | ")}`);
  }
}
