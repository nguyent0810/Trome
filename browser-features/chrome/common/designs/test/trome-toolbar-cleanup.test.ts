// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * The one-time Trome toolbar tidy-up: it takes the rarely used buttons out of
 * the nav-bar once, and never again, so a user who puts one back keeps it.
 */

import {
  assert,
  assertEquals,
  runTests,
} from "../../../test/utils/test_harness.ts";
import type {
  TromeHandledWidgetStore,
  TromeToolbarPlacements,
} from "../type.ts";
import {
  createPrefHandledWidgetStore,
  tidyTromeToolbar,
  TROME_CLUTTER_WIDGETS,
} from "../utils/trome-toolbar-cleanup.ts";

type FakeToolbar = TromeToolbarPlacements & {
  placements: Map<string, string>;
  removed: string[];
};

function fakeToolbar(placements: Record<string, string>): FakeToolbar {
  const map = new Map(Object.entries(placements));
  const removed: string[] = [];
  return {
    placements: map,
    removed,
    getPlacementOfWidget(id) {
      const area = map.get(id);
      return area ? { area } : null;
    },
    removeWidgetFromArea(id) {
      removed.push(id);
      map.delete(id);
    },
  };
}

function memoryStore(initial: string[] = []): TromeHandledWidgetStore & {
  ids: string[];
} {
  const store = {
    ids: [...initial],
    read: () => [...store.ids],
    write: (ids: string[]) => {
      store.ids = [...ids];
    },
  };
  return store;
}

function testRemovesClutterFromNavBar(): void {
  const toolbar = fakeToolbar({
    "fxa-toolbar-menu-button": "nav-bar",
    "profile-manager-button": "nav-bar",
    "undo-closed-tab": "nav-bar",
    "back-button": "nav-bar",
  });
  const removed = tidyTromeToolbar(toolbar, memoryStore());
  assertEquals(
    removed.join(","),
    [...TROME_CLUTTER_WIDGETS].join(","),
    "every clutter button in the nav-bar is removed",
  );
  assertEquals(
    toolbar.placements.get("back-button"),
    "nav-bar",
    "other buttons stay",
  );
}

function testRunsOnlyOnce(): void {
  const store = memoryStore();
  tidyTromeToolbar(fakeToolbar({ "undo-closed-tab": "nav-bar" }), store);
  // The user puts the button back; a later run must leave it alone.
  const again = fakeToolbar({ "undo-closed-tab": "nav-bar" });
  assertEquals(
    tidyTromeToolbar(again, store).length,
    0,
    "a handled widget is never removed again",
  );
  assertEquals(again.removed.length, 0, "nothing removed on the second run");
}

function testLeavesOtherAreasAlone(): void {
  const toolbar = fakeToolbar({ "undo-closed-tab": "PersonalToolbar" });
  const store = memoryStore();
  assertEquals(
    tidyTromeToolbar(toolbar, store).length,
    0,
    "a button the user moved elsewhere stays there",
  );
  assert(
    store.ids.includes("undo-closed-tab"),
    "it still counts as handled",
  );
}

function testWaitsForWidgetsNotCreatedYet(): void {
  const store = memoryStore();
  tidyTromeToolbar(fakeToolbar({}), store);
  assertEquals(store.ids.length, 0, "unknown widgets are not marked handled");
  const later = fakeToolbar({ "profile-manager-button": "nav-bar" });
  assertEquals(
    tidyTromeToolbar(later, store).join(","),
    "profile-manager-button",
    "a widget created later is removed when it appears",
  );
}

function testPrefStoreRoundTrips(): void {
  const pref = "floorp.design.trome.test-handled";
  const store = createPrefHandledWidgetStore(pref);
  try {
    assertEquals(store.read().length, 0, "an unset pref reads as empty");
    store.write(["a", "b"]);
    assertEquals(store.read().join(","), "a,b", "ids round-trip");
  } finally {
    Services.prefs.clearUserPref(pref);
  }
}

export async function runAllTests(): Promise<void> {
  await runTests("trome-toolbar-cleanup.test.ts", [
    {
      name: "removes clutter from the nav-bar",
      fn: testRemovesClutterFromNavBar,
    },
    { name: "runs only once per widget", fn: testRunsOnlyOnce },
    { name: "leaves other areas alone", fn: testLeavesOtherAreasAlone },
    {
      name: "waits for widgets not created yet",
      fn: testWaitsForWidgetsNotCreatedYet,
    },
    { name: "pref store round-trips", fn: testPrefStoreRoundTrips },
  ]);
}
