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
import { getWebPanelChromeWindow } from "../utils/web-panel-browser.ts";
import {
  dropNewTabPreloads,
  type PreloadWindow,
} from "../utils/web-panel-lean-window.ts";
import type { Panel } from "../utils/type.ts";

async function waitFor(check: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A tabbrowser stand-in: real panels element, fake preloading service. */
async function testDropsEveryPreload(): Promise<void> {
  const panels = document.createElement("div");
  document.documentElement.appendChild(panels);
  const gBrowser: { preloadedBrowser: Element | null; tabpanels: Element } = {
    preloadedBrowser: null,
    tabpanels: panels,
  };
  let removed = 0;
  const preloading = {
    removePreloadedBrowser: () => {
      removed++;
      gBrowser.preloadedBrowser?.remove();
      gBrowser.preloadedBrowser = null;
    },
  };
  const fakeWindow = new Proxy(window, {
    get(target, key) {
      if (key === "gBrowser") return gBrowser;
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as unknown as PreloadWindow;
  const preload = () => {
    const browser = document.createElement("div");
    panels.appendChild(browser);
    gBrowser.preloadedBrowser = browser;
  };
  try {
    preload();
    const dispose = dropNewTabPreloads(fakeWindow, () => preloading);
    assertEquals(removed, 1, "a preload made before is dropped at once");
    preload();
    await tick();
    assertEquals(removed, 2, "a later preload is dropped too");
    assertEquals(panels.childElementCount, 0, "its browser is gone");
    panels.appendChild(document.createElement("div"));
    await tick();
    assertEquals(removed, 2, "an ordinary tab panel is left alone");
    dispose();
    preload();
    await tick();
    assertEquals(removed, 2, "nothing is watched after disposal");
  } finally {
    panels.remove();
  }
}

function webPanel(id: string, userContextId: number): Panel {
  return {
    id,
    type: "web",
    url: "data:text/html,<title>lean</title>",
    width: 400,
    userAgent: false,
    userContextId,
    icon: undefined,
    zoomLevel: undefined,
    extensionId: undefined,
    keepAlive: false,
  };
}

type PanelChromeWindow = Window & {
  gBrowser?: {
    preloadedBrowser?: unknown;
    tabpanels?: Element;
    tabs?: unknown[];
  };
  floorpWebPanelContentBrowser?: unknown;
};

/** Real panel windows, with and without a container, never keep a preload. */
async function testPanelWindowsHaveNoNewTabPreload(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar;
  assert(controller, "panel sidebar must be initialized");
  const saved = panelSidebarData();
  const config = panelSidebarConfig();
  const selected = selectedPanelId();
  const plain = "web-panel-lean-plain";
  const container = "web-panel-lean-container";
  const mainPreload = (window as PanelChromeWindow).gBrowser?.preloadedBrowser;
  try {
    setPanelSidebarConfig({ ...config, autoUnload: false });
    setPanelSidebarData([
      ...saved,
      webPanel(plain, 0),
      webPanel(container, 2),
    ]);
    controller.openPanel(plain);
    controller.preloadPanel(controller.getPanelData(container)!);
    for (const id of [plain, container]) {
      let panelWindow: PanelChromeWindow | null = null;
      await waitFor(() => {
        panelWindow = getWebPanelChromeWindow(id) as PanelChromeWindow | null;
        return !!panelWindow?.floorpWebPanelContentBrowser;
      }, `${id} loaded`);
      const win = panelWindow! as PanelChromeWindow;
      // The idle task that preloads runs after the window's startup.
      await new Promise<void>((resolve) => {
        const topic = "browser-idle-startup-tasks-finished";
        const observer = {
          observe(subject: unknown) {
            if (subject !== win) return;
            Services.obs.removeObserver(observer, topic);
            resolve();
          },
        };
        Services.obs.addObserver(observer, topic);
        setTimeout(() => {
          try {
            Services.obs.removeObserver(observer, topic);
          } catch {
            // Already removed.
          }
          resolve();
        }, 8000);
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      assertEquals(
        win.gBrowser?.preloadedBrowser ?? null,
        null,
        `${id}: no preloaded New Tab`,
      );
      assertEquals(
        win.gBrowser?.tabpanels?.childElementCount,
        win.gBrowser?.tabs?.length,
        `${id}: one tab panel per tab, nothing else`,
      );
    }
    if (mainPreload) {
      assertEquals(
        (window as PanelChromeWindow).gBrowser?.preloadedBrowser,
        mainPreload,
        "the main window keeps its own preload",
      );
    }
  } finally {
    controller.unloadBackgroundPanel(plain);
    controller.unloadBackgroundPanel(container);
    controller.closePanel();
    setPanelSidebarData(saved);
    setPanelSidebarConfig(config);
    if (selected) controller.openPanel(selected);
  }
}

export async function runAllTests(): Promise<void> {
  await runTests("webPanelLeanWindow.test.ts", [
    { name: "drops every New Tab preload", fn: testDropsEveryPreload },
    {
      name: "panel windows keep no New Tab preload",
      fn: testPanelWindowsHaveNoNewTabPreload,
    },
  ]);
}
