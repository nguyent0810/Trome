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

/**
 * Bytes about:memory reports for the embedded window of panel `id`: its
 * chrome document, its DOM, its JS realm. Only chrome windows carry the
 * marker, and they live in the parent process.
 */
async function panelWindowReportBytes(id: string): Promise<number> {
  const mgr = Cc["@mozilla.org/memory-reporter-manager;1"].getService(
    Ci.nsIMemoryReporterManager,
  ) as unknown as {
    getReports(
      handle: (
        process: string,
        path: string,
        kind: number,
        units: number,
        amount: number,
      ) => void,
      data: null,
      finish: () => void,
      finishData: null,
      anonymize: boolean,
    ): void;
  };
  // "window(chrome://…?floorpWebPanelId=<id>)" inside the main window's
  // tree, or "top(…, id=N)" for a window of its own.
  const markers = [`floorpWebPanelId=${id})`, `floorpWebPanelId=${id},`];
  let bytes = 0;
  await new Promise<void>((resolve) =>
    mgr.getReports(
      (_process, path, _kind, units, amount) => {
        if (units === 0 && markers.some((m) => path.includes(m))) {
          bytes += amount;
        }
      },
      null,
      () => resolve(),
      null,
      false,
    )
  );
  return bytes;
}

/**
 * The unloaded panel's embedded window must be freed, not kept detached:
 * closing a panel and the idle unload ("asleep") alike, with and without a
 * container.
 */
async function checkUnloadedPanelIsFreed(
  userContextId: number,
  how: "unloadPanel" | "unloadBackgroundPanel",
): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar;
  assert(controller, "panel sidebar must be initialized");
  const saved = panelSidebarData();
  const selected = selectedPanelId();
  const id = `web-panel-teardown-${how}-${userContextId}`;
  let ref: WeakRef<Window> | null = null;
  try {
    setPanelSidebarData([...saved, {
      id,
      type: "web",
      url: "data:text/html,<title>teardown</title>",
      width: 400,
      userAgent: false,
      userContextId,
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
    assert(
      (await panelWindowReportBytes(id)) > 0,
      "about:memory sees the loaded panel window",
    );
    if (how === "unloadBackgroundPanel") {
      // What the idle timer does: the panel is out of view, then asleep.
      controller.closePanel();
      controller.unloadBackgroundPanel(id);
    } else {
      controller.unloadPanel(id);
    }
    // The nested document is torn down asynchronously: collect a few times.
    let reported = -1;
    for (let attempt = 0; attempt < 8; attempt++) {
      await collect();
      reported = await panelWindowReportBytes(id);
      if (ref.deref() === undefined && reported === 0) break;
    }
    assertEquals(
      ref.deref() === undefined,
      true,
      "an unloaded panel's window is garbage collected",
    );
    assertEquals(
      reported,
      0,
      "about:memory no longer reports the panel's chrome window",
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
    {
      name: "unloaded panel window is freed",
      fn: () => checkUnloadedPanelIsFreed(0, "unloadPanel"),
    },
    {
      name: "a container panel put to sleep frees its whole window",
      fn: () => checkUnloadedPanelIsFreed(2, "unloadBackgroundPanel"),
    },
  ]);
}
