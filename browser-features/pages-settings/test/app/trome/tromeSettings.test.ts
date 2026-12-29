// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * The "Trome" settings page: five groups, each made of shortcuts to the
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
import {
  SETTINGS_ROUTES,
  TROME_GROUPS,
  TROME_ROUTE,
  visibleItems,
} from "../../../src/app/trome/groups.ts";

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

function testFiveGroupsInOrder(): void {
  assertEquals(
    TROME_GROUPS.map((group) => group.id).join(","),
    "appearance,apps,notifications,memory,shortcuts",
    "Giao diện, Ứng dụng, Thông báo và Tĩnh, Bộ nhớ, Phím tắt",
  );
  assertEquals(TROME_ROUTE, "/trome", "the page has its own route");
}

function testLinksGoToExistingPages(): void {
  for (const group of TROME_GROUPS) {
    assert(group.items.length > 0, `${group.id} is not empty`);
    for (const item of group.items) {
      if (item.kind === "link" && item.to.startsWith("/")) {
        assert(
          SETTINGS_ROUTES.includes(item.to),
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

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "five groups in order", fn: testFiveGroupsInOrder },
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
    {
      name: "shipped switches show while loading",
      fn: testRequiredSwitchesStayWhileLoading,
    },
  ];
  await runTests("tromeSettings.test.ts", tests);
}
