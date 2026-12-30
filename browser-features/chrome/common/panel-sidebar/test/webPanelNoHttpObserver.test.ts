// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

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
import { getWebPanelContentBrowser } from "../utils/web-panel-browser.ts";

/**
 * Count script-implemented observers only. The removed panel user-agent hook
 * was a JS observer; Gecko itself may add native observers (shown as a bare
 * "[xpconnect wrapped nsISupports]") when a window opens, which this test
 * must not attribute to the panel code.
 */
function observerCount(): number {
  let count = 0;
  const observers = Services.obs.enumerateObservers("http-on-modify-request");
  while (observers.hasMoreElements()) {
    const observer = observers.getNext() as { wrappedJSObject?: unknown };
    const target = (observer.wrappedJSObject ?? observer) as {
      observe?: unknown;
    };
    if (typeof target.observe === "function") count++;
  }
  return count;
}

async function waitFor(check: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting: ${label}`);
}

async function testPanelReuseAndRecreation(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar;
  assert(controller, "panel sidebar must be initialized");
  const config = panelSidebarConfig();
  const panels = panelSidebarData();
  const selected = selectedPanelId();
  const baseline = observerCount();
  const id = "web-panel-request-lifecycle-regression";
  try {
    setPanelSidebarConfig({ ...config, autoUnload: false });
    controller.closePanel();
    setPanelSidebarData([...panels, {
      id,
      type: "web",
      url: "about:blank",
      width: 400,
      userAgent: true,
      userContextId: 0,
      icon: undefined,
      zoomLevel: undefined,
      extensionId: undefined,
    }]);
    for (let cycle = 0; cycle < 3; cycle++) {
      controller.openPanel(id);
      await waitFor(
        () => !!getWebPanelContentBrowser(id)?.browserId,
        `panel ready on cycle ${cycle}`,
      );
      const browser = getWebPanelContentBrowser(id);
      assert(browser, "panel must have an inner content browser");
      assertEquals(
        observerCount(),
        baseline,
        "a mobile panel must not register an HTTP observer",
      );
      controller.closePanel();
      assertEquals(selectedPanelId(), null, "hide clears panel selection");
      assertEquals(
        getWebPanelContentBrowser(id),
        browser,
        "ordinary hide preserves the content browser for reuse",
      );
      controller.openPanel(id);
      assertEquals(
        getWebPanelContentBrowser(id),
        browser,
        "show reuses the same hidden content browser",
      );
      assertEquals(
        observerCount(),
        baseline,
        "hide/show registers no HTTP observer",
      );
      controller.unloadPanel(id);
      await waitFor(() => !getWebPanelContentBrowser(id), "panel unload");
      assertEquals(
        observerCount(),
        baseline,
        "unload/recreation registers no HTTP observer",
      );
    }
  } finally {
    controller.unloadPanel(id);
    setPanelSidebarData(panels);
    setPanelSidebarConfig(config);
    if (selected) controller.openPanel(selected);
  }
}

async function testNativeWindowClose(): Promise<void> {
  const baseline = observerCount();
  const openWindow = (globalThis as unknown as { OpenBrowserWindow(): Window })
    .OpenBrowserWindow;
  let otherWindow: Window | null = null;
  try {
    for (let cycle = 0; cycle < 3; cycle++) {
      const opened = openWindow() as Window & {
        gBrowserInit?: { delayedStartupFinished?: boolean };
      };
      otherWindow = opened;
      await waitFor(
        () => !!opened.gBrowserInit?.delayedStartupFinished,
        `new window startup on cycle ${cycle}`,
      );
      assertEquals(
        observerCount(),
        baseline,
        "a browser window registers no HTTP observer for panels",
      );
      otherWindow.close();
      otherWindow = null;
    }
  } finally {
    otherWindow?.close();
  }
}

export async function runAllTests(): Promise<void> {
  await runTests("webPanelNoHttpObserver.test.ts", [
    {
      name:
        "panel hide/show reuses content and recreations add no HTTP observer",
      fn: testPanelReuseAndRecreation,
    },
    {
      name: "new browser windows add no HTTP observer",
      fn: testNativeWindowClose,
    },
  ]);
}
