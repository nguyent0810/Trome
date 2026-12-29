// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assert,
  assertEquals,
  runTests,
} from "../../../test/utils/test_harness.ts";
import {
  panelSidebarData,
  selectedPanelId,
  setPanelSidebarData,
} from "../data/data.ts";
import { PanelNavigator } from "../panel-navigator.ts";
import {
  releaseWebPanelWindow,
  type TabTrackerLike,
} from "../utils/web-panel-teardown.ts";
import { getWebPanelChromeWindow } from "../utils/web-panel-browser.ts";

function testReleaseSteps(): void {
  const calls: string[] = [];
  const tracked = { id: "tracked" } as unknown as Element;
  const untracked = { id: "untracked" } as unknown as Element;
  const win = {
    document: {
      getElementById: (id: string) =>
        id === "urlbar" ? { remove: () => calls.push("urlbar removed") } : null,
    },
    gBrowser: { tabs: [tracked, untracked] },
  } as unknown as Window;
  const tracker: TabTrackerLike = {
    _tabs: { has: (tab) => tab === tracked },
    emitRemoved: (tab, closing) =>
      calls.push(`removed ${(tab as unknown as { id: string }).id} ${closing}`),
  };
  releaseWebPanelWindow(win, () => tracker);
  assertEquals(
    calls.join(),
    "urlbar removed,removed tracked true",
    "urlbar disconnected; only tabs extensions know are reported closed",
  );
  calls.length = 0;
  releaseWebPanelWindow(win, () => null);
  assertEquals(calls.join(), "urlbar removed", "no extensions loaded");
  const throwing = {
    document: {
      getElementById: () => ({
        remove: () => {
          throw new Error("boom");
        },
      }),
    },
    gBrowser: { tabs: [tracked] },
  } as unknown as Window;
  calls.length = 0;
  releaseWebPanelWindow(throwing, () => tracker);
  assertEquals(
    calls.join(),
    "removed tracked true",
    "a failing step is isolated",
  );
}

async function collect(): Promise<void> {
  const mgr = Cc["@mozilla.org/memory-reporter-manager;1"].getService(
    Ci.nsIMemoryReporterManager,
  );
  for (let i = 0; i < 4; i++) {
    Cu.forceGC();
    Cu.forceCC();
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  await new Promise<void>((resolve) =>
    mgr.minimizeMemoryUsage(() => resolve())
  );
  await new Promise((resolve) => setTimeout(resolve, 500));
}

/** The unloaded panel's embedded window must be freed, not kept detached. */
async function testUnloadedPanelIsFreed(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar;
  assert(controller, "panel sidebar must be initialized");
  const saved = panelSidebarData();
  const selected = selectedPanelId();
  const id = "web-panel-teardown-regression";
  let ref: WeakRef<Window> | null = null;
  try {
    setPanelSidebarData([...saved, {
      id,
      type: "web",
      url: "data:text/html,<title>teardown</title>",
      width: 400,
      userAgent: false,
      userContextId: 0,
      icon: undefined,
      zoomLevel: undefined,
      extensionId: undefined,
      keepAlive: false,
    }]);
    controller.openPanel(id);
    for (let i = 0; i < 200; i++) {
      const win = getWebPanelChromeWindow(id) as
        | (Window & { floorpWebPanelContentBrowser?: unknown })
        | null;
      if (win?.floorpWebPanelContentBrowser) {
        ref = new WeakRef(win);
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert(ref, "panel window must load");
    // Let the panel settle (urlbar and tabbrowser listeners are in place).
    await new Promise((resolve) => setTimeout(resolve, 1000));
    controller.unloadPanel(id);
    // The nested document is torn down asynchronously: collect a few times.
    for (let attempt = 0; attempt < 8; attempt++) {
      await collect();
      if (ref.deref() === undefined) break;
    }
    assertEquals(
      ref.deref() === undefined,
      true,
      "an unloaded panel's window is garbage collected",
    );
  } finally {
    controller.unloadPanel(id);
    setPanelSidebarData(saved);
    if (selected) controller.openPanel(selected);
  }
}

export async function runAllTests(): Promise<void> {
  await runTests("webPanelTeardown.test.ts", [
    { name: "release steps", fn: testReleaseSteps },
    { name: "unloaded panel window is freed", fn: testUnloadedPanelIsFreed },
  ]);
}
