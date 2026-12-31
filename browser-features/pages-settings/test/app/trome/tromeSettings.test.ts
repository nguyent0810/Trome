// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * The "Trome" settings page: six groups, each made of shortcuts to the
 * existing settings and switches that drive existing prefs. A switch whose
 * pref does not exist (a feature not shipped yet) is not shown: no fake
 * switches.
 */

import enUS from "../../../src/lib/i18n/locales/en-US.json" with {
  type: "json",
};
import viVN from "../../../src/lib/i18n/locales/vi-VN.json" with {
  type: "json",
};
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../../chrome/test/utils/test_harness.ts";
import appSource from "../../../src/App.tsx?raw";
import {
  TROME_GROUPS,
  TROME_ROUTE,
  visibleItems,
} from "../../../src/app/trome/groups.ts";
import {
  DEFAULT_PUSH_SLEEP_MINUTES,
  MEMORY_INDICATOR_PREF,
  PEEK_PREF,
  PUSH_SLEEP_MINUTES_PREF,
  TROME_SWITCHES,
  URL_AUTOFILL_PREF,
} from "../../../src/app/trome/switches.ts";

/** The routes App.tsx really declares, with a leading slash. */
function appRoutes(): string[] {
  return [...appSource.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) =>
    m[1].startsWith("/") ? m[1] : `/${m[1]}`
  );
}

/** Reads a dotted i18n key out of a locale table. */
function lookup(table: unknown, key: string): unknown {
  return key.split(".").reduce<unknown>(
    (node, part) =>
      node && typeof node === "object"
        ? (node as Record<string, unknown>)[part]
        : undefined,
    table,
  );
}

function testSixGroupsInOrder(): void {
  assertEquals(
    TROME_GROUPS.map((group) => group.id).join(","),
    "appearance,apps,notifications,memory,shortcuts,typing",
    "Giao diện, App, Thông báo và Tĩnh, Bộ nhớ, Phím tắt, Gõ tiếng Việt",
  );
  assertEquals(TROME_ROUTE, "/trome", "the page has its own route");
  assert(appRoutes().includes(TROME_ROUTE), "App.tsx declares /trome");
}

function testLinksGoToExistingPages(): void {
  for (const group of TROME_GROUPS) {
    assert(group.items.length > 0, `${group.id} is not empty`);
    for (const item of group.items) {
      if (item.kind === "link" && item.to.startsWith("/")) {
        assert(
          appRoutes().includes(item.to),
          `${group.id}/${item.id} links to a real page: ${item.to}`,
        );
      }
    }
  }
}

function testEveryGroupLinksToItsFullSettings(): void {
  for (const group of TROME_GROUPS) {
    assert(
      group.items.some((item) => item.kind === "link"),
      `${group.id} has a shortcut to the full settings`,
    );
  }
}

function testStringsExistInBothLanguages(): void {
  const missing: string[] = [];
  const keys = ["trome.title", "trome.description", "sidebar.advanced"];
  for (const group of TROME_GROUPS) {
    keys.push(`trome.groups.${group.id}.title`);
    for (const item of group.items) {
      keys.push(`trome.items.${item.id}.label`);
      keys.push(`trome.items.${item.id}.description`);
    }
  }
  for (const [name, table] of [["en-US", enUS], ["vi-VN", viVN]] as const) {
    for (const key of keys) {
      if (typeof lookup(table, key) !== "string") {
        missing.push(`${name}:${key}`);
      }
    }
  }
  assertEquals(missing.join(", "), "", "every string is translated");
}

function testMissingPrefHidesTheSwitch(): void {
  const notifications = TROME_GROUPS.find((g) => g.id === "notifications");
  assert(notifications, "notifications group exists");
  const peek = notifications.items.find((item) => item.id === "peek");
  assert(peek?.kind === "switch", "peek is a switch");
  assert(peek.optional === true, "peek only shows when its pref exists");

  const withoutPeek = visibleItems(notifications, new Map([["peek", null]]));
  assert(
    !withoutPeek.some((item) => item.id === "peek"),
    "pref missing: no switch",
  );
  const withPeek = visibleItems(notifications, new Map([["peek", true]]));
  assert(
    withPeek.some((item) => item.id === "peek"),
    "pref present: the switch shows",
  );
}

function testRequiredSwitchesStayWhileLoading(): void {
  const memory = TROME_GROUPS.find((g) => g.id === "memory");
  assert(memory, "memory group exists");
  const items = visibleItems(memory, new Map());
  assert(
    items.some((item) => item.id === "smartSleep"),
    "a switch of a shipped feature shows before its value is read",
  );
}

function testEverySwitchHasAnAdapter(): void {
  for (const group of TROME_GROUPS) {
    for (const item of group.items) {
      if (item.kind === "switch") {
        assert(
          TROME_SWITCHES[item.id],
          `${item.id} reads and writes a setting`,
        );
      }
    }
  }
}

/** Runs `fn` with `name` cleared, then restores the user value. */
async function withPrefCleared(
  name: string,
  fn: () => Promise<void>,
): Promise<void> {
  const had = Services.prefs.prefHasUserValue(name);
  const value = had ? Services.prefs.getBoolPref(name) : false;
  Services.prefs.clearUserPref(name);
  try {
    await fn();
  } finally {
    if (had) Services.prefs.setBoolPref(name, value);
    else Services.prefs.clearUserPref(name);
  }
}

async function testPrefAdapters(): Promise<void> {
  if (Services.prefs.getPrefType(PEEK_PREF) === Services.prefs.PREF_INVALID) {
    assertEquals(
      await TROME_SWITCHES.peek.read(),
      null,
      "Peek is not shipped: its switch reads null and stays hidden",
    );
  }
  await withPrefCleared(MEMORY_INDICATOR_PREF, async () => {
    assertEquals(
      await TROME_SWITCHES.memoryIndicator.read(),
      true,
      "the memory line is on by default",
    );
    await TROME_SWITCHES.memoryIndicator.write(false);
    assertEquals(
      Services.prefs.getBoolPref(MEMORY_INDICATOR_PREF),
      false,
      "the switch writes the pref the tab column reads",
    );
    assertEquals(
      await TROME_SWITCHES.memoryIndicator.read(),
      false,
      "and reads it back",
    );
  });
}

function testAutofillSwitchExplainsUnikey(): void {
  const typing = TROME_GROUPS.find((g) => g.id === "typing");
  assert(typing, "typing group exists");
  const autofill = typing.items.find((item) => item.id === "urlAutofill");
  assert(autofill?.kind === "switch", "address autofill is a switch");
  assert(!autofill.optional, "autofill exists in every build");
  assertEquals(URL_AUTOFILL_PREF, "browser.urlbar.autoFill", "Firefox pref");
  const vi = lookup(viVN, "trome.items.urlAutofill.description");
  assert(
    typeof vi === "string" && vi.includes("Unikey") && vi.includes("dđ"),
    "the Vietnamese hint names the Unikey dd -> dđ problem",
  );
}

async function testPushSleepAdapter(): Promise<void> {
  const had = Services.prefs.prefHasUserValue(PUSH_SLEEP_MINUTES_PREF);
  const saved = had ? Services.prefs.getIntPref(PUSH_SLEEP_MINUTES_PREF) : 0;
  try {
    Services.prefs.clearUserPref(PUSH_SLEEP_MINUTES_PREF);
    assertEquals(
      await TROME_SWITCHES.pushSleep.read(),
      true,
      "early sleep is on by default",
    );
    await TROME_SWITCHES.pushSleep.write(false);
    assertEquals(Services.prefs.getIntPref(PUSH_SLEEP_MINUTES_PREF), 0);
    assertEquals(await TROME_SWITCHES.pushSleep.read(), false);
    await TROME_SWITCHES.pushSleep.write(true);
    assertEquals(
      Services.prefs.getIntPref(PUSH_SLEEP_MINUTES_PREF),
      DEFAULT_PUSH_SLEEP_MINUTES,
    );
    Services.prefs.setIntPref(PUSH_SLEEP_MINUTES_PREF, 12);
    await TROME_SWITCHES.pushSleep.write(true);
    assertEquals(
      Services.prefs.getIntPref(PUSH_SLEEP_MINUTES_PREF),
      12,
      "a delay chosen in about:config is kept",
    );
  } finally {
    if (had) Services.prefs.setIntPref(PUSH_SLEEP_MINUTES_PREF, saved);
    else Services.prefs.clearUserPref(PUSH_SLEEP_MINUTES_PREF);
  }
}

async function testAutofillAdapter(): Promise<void> {
  await withPrefCleared(URL_AUTOFILL_PREF, async () => {
    assertEquals(
      await TROME_SWITCHES.urlAutofill.read(),
      true,
      "address autofill stays on by default",
    );
    await TROME_SWITCHES.urlAutofill.write(false);
    assertEquals(
      Services.prefs.getBoolPref(URL_AUTOFILL_PREF),
      false,
      "turning it off writes the Firefox pref",
    );
  });
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "six groups in order", fn: testSixGroupsInOrder },
    { name: "links go to existing pages", fn: testLinksGoToExistingPages },
    {
      name: "every group links to its full settings",
      fn: testEveryGroupLinksToItsFullSettings,
    },
    {
      name: "strings exist in English and Vietnamese",
      fn: testStringsExistInBothLanguages,
    },
    {
      name: "a missing pref hides its switch",
      fn: testMissingPrefHidesTheSwitch,
    },
    { name: "every switch has an adapter", fn: testEverySwitchHasAnAdapter },
    { name: "pref adapters read and write", fn: testPrefAdapters },
    {
      name: "autofill switch explains the Unikey problem",
      fn: testAutofillSwitchExplainsUnikey,
    },
    { name: "autofill adapter", fn: testAutofillAdapter },
    { name: "push sleep adapter", fn: testPushSleepAdapter },
    {
      name: "shipped switches show while loading",
      fn: testRequiredSwitchesStayWhileLoading,
    },
  ];
  await runTests("tromeSettings.test.ts", tests);
}
