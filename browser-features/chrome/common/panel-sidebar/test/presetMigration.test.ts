// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  KEEP_ALIVE_CHAT_MIGRATION_PREF,
  MESSENGER_URL,
  MESSENGER_URL_MIGRATION_PREF,
  migrateKeepAliveChat,
  migrateMessengerUrl,
  migrateTromePresets,
} from "../data/migration.ts";
import { SOCIAL_SERVICES } from "../utils/social-preset.ts";
import {
  addedCatalogKeys,
  catalogService,
  catalogServiceForUrl,
} from "../utils/service-catalog.ts";
import type { Panel } from "../utils/type.ts";
import {
  assert,
  assertEquals,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

const DATA_PREF = "floorp.panelSidebar.data";

function webPanel(id: string, url: string, keepAlive?: boolean): Panel {
  return {
    id,
    type: "web",
    url,
    width: 0,
    icon: undefined,
    userContextId: 3,
    zoomLevel: undefined,
    userAgent: false,
    extensionId: undefined,
    ...(keepAlive === undefined ? {} : { keepAlive }),
  };
}

/** In-memory pref store with the calls the migration makes. */
function fakePrefs(initial: Record<string, string | boolean> = {}) {
  const values = new Map<string, string | boolean>(Object.entries(initial));
  return {
    values,
    prefHasUserValue: (name: string) => values.has(name),
    getStringPref: (name: string, fallback = "") =>
      typeof values.get(name) === "string"
        ? values.get(name) as string
        : fallback,
    setStringPref: (name: string, value: string) =>
      void values.set(name, value),
    getBoolPref: (name: string, fallback = false) =>
      typeof values.get(name) === "boolean"
        ? values.get(name) as boolean
        : fallback,
    setBoolPref: (name: string, value: boolean) => void values.set(name, value),
  };
}

function storedPanels(prefs: ReturnType<typeof fakePrefs>): Panel[] {
  return (JSON.parse(prefs.getStringPref(DATA_PREF)) as { data: Panel[] })
    .data;
}

function testPresetsOpenFacebookMessages(): void {
  const preset = SOCIAL_SERVICES.find((s) => s.key === "messenger");
  assertEquals(
    preset?.url,
    MESSENGER_URL,
    "preset opens facebook.com/messages",
  );
  assertEquals(
    catalogService("messenger")?.url,
    MESSENGER_URL,
    "catalog tile opens facebook.com/messages",
  );
  assertEquals(
    catalogServiceForUrl("https://www.facebook.com/messages/t/1")?.key,
    "messenger",
    "a facebook.com/messages panel is Messenger",
  );
  assertEquals(
    catalogServiceForUrl("https://www.facebook.com/groups/1")?.key,
    "facebook",
    "other facebook.com pages are Facebook",
  );
  for (
    const url of [
      "https://www.facebook.com/messages",
      "https://m.facebook.com/messages/t/1",
    ]
  ) {
    assertEquals(catalogServiceForUrl(url)?.key, "messenger", url);
  }
  for (
    const url of [
      "https://www.facebook.com/messagesfoo",
      "https://m.facebook.com/",
      "https://www.facebook.com/",
    ]
  ) {
    assertEquals(catalogServiceForUrl(url)?.key, "facebook", url);
  }
  assertEquals(
    catalogServiceForUrl("https://mail.google.com/")?.key,
    "gmail",
    "host match without the path still finds the app",
  );
  assertEquals(
    catalogServiceForUrl("https://www.messenger.com/")?.key,
    "messenger",
    "an old messenger.com panel is still Messenger",
  );
  const added = addedCatalogKeys([webPanel("m", MESSENGER_URL)]);
  assert(added.has("messenger") && !added.has("facebook"), "tiles told apart");
  assertEquals(
    SOCIAL_SERVICES.find((s) => s.key === "facebook")?.url,
    "https://www.facebook.com/",
    "Facebook stays a separate panel",
  );
}

function testGmailAndSlackKeptAwake(): void {
  for (const key of ["gmail", "slack"]) {
    assertEquals(
      SOCIAL_SERVICES.find((s) => s.key === key)?.keepAlive,
      true,
      `${key} preset kept awake`,
    );
    assertEquals(
      catalogService(key)?.keepAlive,
      true,
      `${key} catalog tile kept awake`,
    );
  }
}

function testMessengerUrlMovesOnlyUntouchedPanels(): void {
  const { panels, changed } = migrateMessengerUrl([
    webPanel("social-messenger", "https://www.messenger.com/"),
    webPanel("copy-1", "https://messenger.com"),
    webPanel("custom", "https://www.messenger.com/t/12345"),
    webPanel("social-facebook", "https://www.facebook.com/"),
    webPanel("other", "https://example.com/"),
  ]);
  assert(changed, "reports a change");
  assertEquals(panels[0].url, MESSENGER_URL, "preset panel moves");
  assertEquals(panels[1].url, MESSENGER_URL, "account copy moves");
  assertEquals(
    panels[2].url,
    "https://www.messenger.com/t/12345",
    "a URL the user chose stays",
  );
  assertEquals(panels[3].url, "https://www.facebook.com/", "Facebook stays");
  assertEquals(panels[0].userContextId, 3, "container kept");
  assertEquals(panels.length, 5, "no panel merged or dropped");
}

function testMessengerUrlNoChange(): void {
  const input = [webPanel("social-messenger", MESSENGER_URL)];
  const { panels, changed } = migrateMessengerUrl(input);
  assert(!changed, "already migrated");
  assertEquals(panels[0], input[0], "same panel back");
}

function testKeepAliveTurnsOnOldDefaultsOnly(): void {
  const { panels, changed } = migrateKeepAliveChat([
    webPanel("social-gmail", "https://mail.google.com/mail/", false),
    webPanel("social-slack", "https://app.slack.com/client", false),
    webPanel("social-facebook", "https://www.facebook.com/", false),
    webPanel("gmail-copy", "https://mail.google.com/mail/", false),
  ]);
  assert(changed, "reports a change");
  assertEquals(panels[0].keepAlive, true, "Gmail kept awake");
  assertEquals(panels[1].keepAlive, true, "Slack kept awake");
  assertEquals(panels[2].keepAlive, false, "Facebook untouched");
  assertEquals(panels[3].keepAlive, false, "panels the user added untouched");
}

function testMigrationRunsOnceAndLaterChoiceSticks(): void {
  const prefs = fakePrefs({
    [DATA_PREF]: JSON.stringify({
      data: [
        webPanel("social-messenger", "https://www.messenger.com/", true),
        webPanel("social-gmail", "https://mail.google.com/mail/", false),
      ],
    }),
  });
  migrateTromePresets(prefs);
  let panels = storedPanels(prefs);
  assertEquals(panels[0].url, MESSENGER_URL, "Messenger moved");
  assertEquals(panels[1].keepAlive, true, "Gmail kept awake");
  assertEquals(prefs.getBoolPref(KEEP_ALIVE_CHAT_MIGRATION_PREF), true, "done");
  assertEquals(prefs.getBoolPref(MESSENGER_URL_MIGRATION_PREF), true, "done");

  // The user turns Gmail back to sleeping and points Messenger elsewhere.
  prefs.setStringPref(
    DATA_PREF,
    JSON.stringify({
      data: [
        webPanel("social-messenger", "https://www.messenger.com/", true),
        webPanel("social-gmail", "https://mail.google.com/mail/", false),
      ],
    }),
  );
  migrateTromePresets(prefs);
  panels = storedPanels(prefs);
  assertEquals(panels[1].keepAlive, false, "the user's choice sticks");
  assertEquals(
    panels[0].url,
    "https://www.messenger.com/",
    "the migration does not run twice",
  );
}

function testFreshProfileOnlyMarksDone(): void {
  const prefs = fakePrefs();
  migrateTromePresets(prefs);
  assert(!prefs.prefHasUserValue(DATA_PREF), "defaults left as they are");
  assertEquals(prefs.getBoolPref(KEEP_ALIVE_CHAT_MIGRATION_PREF), true, "done");
}

function testGarbageEntriesSkipped(): void {
  const prefs = fakePrefs({
    [DATA_PREF]: JSON.stringify({
      data: [
        null,
        "junk",
        42,
        webPanel("social-messenger", "https://www.messenger.com/"),
        webPanel("social-gmail", "https://mail.google.com/mail/", false),
      ],
    }),
  });
  migrateTromePresets(prefs);
  const data = (JSON.parse(prefs.getStringPref(DATA_PREF)) as {
    data: unknown[];
  }).data;
  assertEquals(data[0], null, "null kept as it was");
  assertEquals((data[3] as Panel).url, MESSENGER_URL, "Messenger moved");
  assertEquals((data[4] as Panel).keepAlive, true, "Gmail kept awake");
  assertEquals(prefs.getBoolPref(MESSENGER_URL_MIGRATION_PREF), true, "done");
  assertEquals(prefs.getBoolPref(KEEP_ALIVE_CHAT_MIGRATION_PREF), true, "done");
}

function testBrokenDataLeftAlone(): void {
  const prefs = fakePrefs({ [DATA_PREF]: "not-json" });
  migrateTromePresets(prefs);
  assertEquals(prefs.getStringPref(DATA_PREF), "not-json", "not rewritten");
}

export function runAllTests(): void {
  const tests: TestCase[] = [
    {
      name: "presets open facebook.com/messages",
      fn: testPresetsOpenFacebookMessages,
    },
    { name: "Gmail and Slack kept awake", fn: testGmailAndSlackKeptAwake },
    {
      name: "Messenger URL moves only untouched panels",
      fn: testMessengerUrlMovesOnlyUntouchedPanels,
    },
    { name: "Messenger URL no change", fn: testMessengerUrlNoChange },
    {
      name: "keepAlive turns on old defaults only",
      fn: testKeepAliveTurnsOnOldDefaultsOnly,
    },
    {
      name: "migration runs once and later choice sticks",
      fn: testMigrationRunsOnceAndLaterChoiceSticks,
    },
    {
      name: "fresh profile only marks done",
      fn: testFreshProfileOnlyMarksDone,
    },
    { name: "garbage entries skipped", fn: testGarbageEntriesSkipped },
    { name: "broken data left alone", fn: testBrokenDataLeftAlone },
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
    throw new Error(
      `presetMigration.test.ts failures: ${failures.join(" | ")}`,
    );
  }
}
