// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  panelMaySleep,
  SLEEP_SNAPSHOT_BUDGET_BYTES,
  type SleepSnapshot,
  sleepSnapshotScale,
  sleepSnapshotSkipReason,
  SleepSnapshotStore,
  sleepSnapshotTag,
} from "../utils/panel-snapshot.ts";
import type { Panel } from "../utils/type.ts";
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
import {
  peekSleepSnapshot,
  sleepSnapshotBytes,
} from "../utils/panel-snapshot-gecko.ts";
import { getWebPanelContentBrowser } from "../utils/web-panel-browser.ts";
import { isPanelHushedByFocus } from "../utils/focus-mode-state.ts";
import { poppedOutWindow } from "../utils/popped-out.ts";

const ok = {
  enabled: true,
  panelType: "web" as const,
  privateWindow: false,
  hushedByFocus: false,
  screenSharing: false,
  poppedOut: false,
};

function blob(bytes: number, tag = "t"): SleepSnapshot {
  return {
    blob: new Blob([new Uint8Array(bytes)], { type: "image/webp" }),
    tag,
    rect: { x: 0, y: 0, width: 10, height: 10 },
  };
}

function panel(overrides: Partial<Panel> = {}): Panel {
  return {
    id: "p",
    type: "web",
    url: "https://chat.example/app",
    width: 0,
    icon: undefined,
    userContextId: 2,
    zoomLevel: undefined,
    userAgent: false,
    extensionId: undefined,
    keepAlive: false,
    ...overrides,
  };
}

function testMaySleep(): void {
  const config = {
    globalWidth: 400,
    autoUnload: false,
    position_start: true,
    displayed: true,
    webExtensionRunningEnabled: false,
    idleUnloadMinutes: 10,
  };
  assert(panelMaySleep(panel(), config, null), "hidden, unloads after 10 min");
  assert(
    !panelMaySleep(panel(), { ...config, idleUnloadMinutes: 0 }, null),
    "idle unload off",
  );
  assert(
    !panelMaySleep(panel({ keepAlive: true }), config, null),
    "kept running",
  );
  assert(!panelMaySleep(panel(), config, "p"), "still shown");
  assert(!panelMaySleep(undefined, config, null), "no panel");
  const telegram = panel({
    url: "https://web.telegram.org/a/",
    keepAlive: true,
  });
  assert(
    panelMaySleep(telegram, config, null, 5),
    "an app woken by push sleeps even when kept running",
  );
  assert(
    panelMaySleep(telegram, { ...config, idleUnloadMinutes: 0 }, null, 5),
    "whatever the idle setting",
  );
  assert(
    !panelMaySleep(telegram, config, null, 0),
    "unless early sleep is off",
  );
}

function testTag(): void {
  const tag = sleepSnapshotTag(panel());
  assertEquals(tag, "https://chat.example|2", "origin and container");
  assertEquals(
    sleepSnapshotTag(panel({ url: "https://chat.example/other" })),
    tag,
    "same site, other page: same tag",
  );
  const store = new SleepSnapshotStore();
  store.put("p", blob(10, tag));
  assertEquals(
    store.take("p", sleepSnapshotTag(panel({ userContextId: 3 }))),
    undefined,
    "another container: not shown",
  );
  assertEquals(store.size, 0, "and dropped");
  store.put("p", blob(10, tag));
  assertEquals(
    store.take("p", sleepSnapshotTag(panel({ url: "https://other.example/" }))),
    undefined,
    "another site: not shown",
  );
  store.put("p", blob(10, tag));
  assertEquals(store.take("p", tag)?.blob.size, 10, "same: shown");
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
  assertEquals(store.take("a")?.blob.size, 100, "taken");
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
    const page = () =>
      getWebPanelContentBrowser(id) as
        | { contentTitle?: string; currentURI?: nsIURI }
        | null;
    controller.openPanel(id);
    // Pictures of other panels (earlier tests leave view too) share the
    // 1 MB budget and may be evicted: follow this panel's picture, not the
    // store's total.
    assert(
      await waitFor(() => page()?.contentTitle === "snapshot", 15_000),
      "the panel page loaded",
    );
    await wait(300); // One paint after load.
    const before = sleepSnapshotBytes();
    controller.closePanel();
    const pictured = await waitFor(
      () => peekSleepSnapshot(id) !== undefined,
      5_000,
    );
    assert(
      pictured,
      `a panel that may sleep is pictured as it leaves view (${
        JSON.stringify({
          before,
          now: sleepSnapshotBytes(),
          url: page()?.currentURI?.spec.slice(0, 30),
          hushed: isPanelHushedByFocus(id),
          poppedOut: poppedOutWindow(id) !== null,
          enabled: Services.prefs.getBoolPref(
            "trome.panel.sleepSnapshot.enabled",
            true,
          ),
        })
      })`,
    );
    const picture = peekSleepSnapshot(id);
    assert(picture, "the picture is kept for the panel");
    const bitmap = await createImageBitmap(picture.blob);
    try {
      assert(
        Math.abs(bitmap.width - Math.round(picture.rect.width)) <= 1 &&
          Math.abs(bitmap.height - Math.round(picture.rect.height)) <= 1,
        `picture is the content's size (${bitmap.width}x${bitmap.height} vs ${picture.rect.width}x${picture.rect.height})`,
      );
      assert(picture.rect.height > 200, "drawn while laid out, not collapsed");
      const canvas = document!.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "canvas",
      ) as HTMLCanvasElement;
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const [r, g, b] = context.getImageData(
        Math.floor(bitmap.width / 2),
        Math.floor(bitmap.height / 2),
        1,
        1,
      ).data;
      assert(
        r > 150 && g < 100 && b < 100,
        `picture shows the page, not a blank (${r},${g},${b})`,
      );
    } finally {
      bitmap.close();
    }

    controller.unloadBackgroundPanel(id);
    assert(!controller.isPanelLoaded(id), "unloading stays immediate");
    const woke = Date.now();
    controller.openPanel(id);
    const shown = overlay() as HTMLElement | null;
    assert(shown, "the picture covers the woken panel");
    const host = controller.getBrowserElement(id)!.getBoundingClientRect();
    const box = shown.getBoundingClientRect();
    assert(
      box.left >= host.left - 1 && box.right <= host.right + 1 &&
        box.top >= host.top - 1 && box.bottom <= host.bottom + 1,
      "the picture sits over the panel's page",
    );
    assertEquals(
      peekSleepSnapshot(id),
      undefined,
      "a picture is shown once, then forgotten",
    );
    // Well before SLEEP_SNAPSHOT_MAX_SHOW_MS: the load signal removes it.
    assert(
      await waitFor(() => !overlay(), 8_000),
      "the picture goes once the page has loaded",
    );
    assert(Date.now() - woke < 8_000, "removed by the page, not the timeout");

    setPanelSidebarConfig({ ...savedConfig, idleUnloadMinutes: 0 });
    controller.closePanel();
    await wait(500);
    assertEquals(
      peekSleepSnapshot(id),
      undefined,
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
    { name: "may sleep", fn: testMaySleep },
    { name: "tag", fn: testTag },
    { name: "picture shown on wake", fn: testPictureShownOnWake },
  ]);
}
