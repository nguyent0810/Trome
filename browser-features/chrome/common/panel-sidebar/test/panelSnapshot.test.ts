// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  SLEEP_SNAPSHOT_BUDGET_BYTES,
  sleepSnapshotScale,
  sleepSnapshotSkipReason,
  SleepSnapshotStore,
} from "../utils/panel-snapshot.ts";
import {
  assert,
  assertEquals,
  runTests,
} from "../../../test/utils/test_harness.ts";
import {
  panelSidebarConfig,
  panelSidebarData,
  selectedPanelId,
  setPanelSidebarConfig,
  setPanelSidebarData,
} from "../data/data.ts";
import { PanelNavigator } from "../panel-navigator.ts";
import { sleepSnapshotBytes } from "../utils/panel-snapshot-gecko.ts";

const ok = {
  enabled: true,
  panelType: "web" as const,
  privateWindow: false,
  hushedByFocus: false,
  screenSharing: false,
  poppedOut: false,
};

function blob(bytes: number): Blob {
  return new Blob([new Uint8Array(bytes)], { type: "image/webp" });
}

function testSkipReasons(): void {
  assertEquals(sleepSnapshotSkipReason(ok), null, "a plain web panel");
  assertEquals(
    sleepSnapshotSkipReason({ ...ok, enabled: false }),
    "disabled",
    "pref off",
  );
  assertEquals(
    sleepSnapshotSkipReason({ ...ok, panelType: "static" }),
    "not-web",
    "only web panels",
  );
  assertEquals(
    sleepSnapshotSkipReason({ ...ok, privateWindow: true }),
    "private",
    "private windows",
  );
  assertEquals(
    sleepSnapshotSkipReason({ ...ok, hushedByFocus: true }),
    "focus",
    "apps hidden by focus mode",
  );
  assertEquals(
    sleepSnapshotSkipReason({ ...ok, screenSharing: true }),
    "screen-sharing",
    "while the screen is shared",
  );
  assertEquals(
    sleepSnapshotSkipReason({ ...ok, poppedOut: true }),
    "popped-out",
    "apps that moved to a floating window",
  );
}

function testScale(): void {
  assertEquals(sleepSnapshotScale(520, 1000, 1), 1, "small panel at 1x");
  assertEquals(sleepSnapshotScale(520, 1000, 1.25), 1, "never above 1x");
  const big = sleepSnapshotScale(1600, 1200, 2);
  assert(big < 1 && 1600 * 1200 * big * big <= 640_000 + 1, "area capped");
  assertEquals(sleepSnapshotScale(0, 1000, 1), 0, "nothing to draw");
}

function testStoreTakeOnce(): void {
  const store = new SleepSnapshotStore();
  assertEquals(store.size, 0, "empty");
  store.put("a", blob(100));
  assertEquals(store.totalBytes, 100, "counts bytes");
  assertEquals(store.take("a")?.size, 100, "taken");
  assertEquals(store.take("a"), undefined, "taken only once");
  assertEquals(store.totalBytes, 0, "bytes released");
}

function testStoreReplaceAndDrop(): void {
  const store = new SleepSnapshotStore();
  store.put("a", blob(100));
  store.put("a", blob(40));
  assertEquals(store.totalBytes, 40, "a newer snapshot replaces");
  store.drop("a");
  assertEquals(store.size, 0, "dropped");
  store.put("b", blob(10));
  store.clear();
  assertEquals(store.totalBytes, 0, "cleared");
}

function testStoreBudgetEvictsOldest(): void {
  const store = new SleepSnapshotStore(250);
  store.put("a", blob(100));
  store.put("b", blob(100));
  store.put("c", blob(100));
  assertEquals(store.take("a"), undefined, "oldest evicted");
  assertEquals(store.totalBytes, 200, "within budget");
  store.put("huge", blob(300));
  assertEquals(store.take("huge"), undefined, "one over budget not kept");
  assertEquals(store.totalBytes, 200, "others kept");
  assertEquals(SLEEP_SNAPSHOT_BUDGET_BYTES, 1024 * 1024, "1 MB default");
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check: () => boolean, ms: number): Promise<boolean> {
  for (let waited = 0; waited < ms; waited += 50) {
    if (check()) return true;
    await wait(50);
  }
  return check();
}

/**
 * In the real sidebar: a panel leaving view is pictured (it may sleep), the
 * picture shows over it when it wakes and goes once it has loaded. With idle
 * unload off nothing is pictured.
 */
async function testPictureShownOnWake(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar;
  assert(controller, "panel sidebar must be initialized");
  const savedData = panelSidebarData();
  const savedConfig = panelSidebarConfig();
  const selected = selectedPanelId();
  const id = "panel-snapshot-test";
  const html = "<title>snapshot</title><body style='background:#c33'>x</body>";
  const overlay = () =>
    document?.querySelector(`.trome-wake-snapshot[data-panel-id="${id}"]`);
  try {
    setPanelSidebarConfig({ ...savedConfig, idleUnloadMinutes: 10 });
    setPanelSidebarData([...savedData, {
      id,
      type: "web",
      url: `data:text/html,${encodeURIComponent(html)}`,
      width: 400,
      userAgent: false,
      userContextId: 0,
      icon: undefined,
      zoomLevel: undefined,
      extensionId: undefined,
      keepAlive: false,
    }]);
    controller.openPanel(id);
    const before = sleepSnapshotBytes();
    await wait(2500);
    controller.closePanel();
    assert(
      await waitFor(() => sleepSnapshotBytes() > before, 3000),
      "a panel that may sleep is pictured as it leaves view",
    );
    controller.unloadBackgroundPanel(id);
    assert(!controller.isPanelLoaded(id), "unloading stays immediate");
    controller.openPanel(id);
    assert(overlay(), "the picture covers the woken panel");
    assertEquals(
      sleepSnapshotBytes(),
      before,
      "a picture is shown once, then forgotten",
    );
    assert(
      await waitFor(() => !overlay(), 15_500),
      "the picture goes once the page has loaded",
    );

    setPanelSidebarConfig({ ...savedConfig, idleUnloadMinutes: 0 });
    controller.closePanel();
    await wait(500);
    assertEquals(
      sleepSnapshotBytes(),
      before,
      "nothing is pictured while idle unload is off",
    );
  } finally {
    controller.unloadPanel(id);
    setPanelSidebarData(savedData);
    setPanelSidebarConfig(savedConfig);
    if (selected) controller.openPanel(selected);
  }
}

export async function runAllTests(): Promise<void> {
  await runTests("panelSnapshot.test.ts", [
    { name: "skip reasons", fn: testSkipReasons },
    { name: "scale", fn: testScale },
    { name: "store take once", fn: testStoreTakeOnce },
    { name: "store replace and drop", fn: testStoreReplaceAndDrop },
    { name: "store budget evicts oldest", fn: testStoreBudgetEvictsOldest },
    { name: "picture shown on wake", fn: testPictureShownOnWake },
  ]);
}
