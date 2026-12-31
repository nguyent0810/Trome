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
import {
  POP_OUT_HEIGHT,
  POP_OUT_MAX_WIDTH,
  POP_OUT_MIN_WIDTH,
  popOutPosition,
  popOutSize,
  popOutUrl,
} from "../utils/panel-pop-out.ts";
import type { Panel, PanelPopOutResult } from "../utils/type.ts";

async function waitFor(check: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

function testUrl(): void {
  assertEquals(
    popOutUrl("https://chat.zalo.me/", "https://chat.zalo.me/?c=42"),
    "https://chat.zalo.me/?c=42",
    "the open conversation comes along",
  );
  assertEquals(
    popOutUrl("https://www.messenger.com/", null),
    "https://www.messenger.com/",
    "an unloaded panel opens at its own address",
  );
  assertEquals(
    popOutUrl("https://www.messenger.com/", "about:blank"),
    "https://www.messenger.com/",
    "a panel still loading opens at its own address",
  );
}

function testSizeAndPosition(): void {
  assertEquals(
    popOutSize(400, 1040).width,
    400,
    "panel width kept when it fits",
  );
  assertEquals(popOutSize(200, 1040).width, POP_OUT_MIN_WIDTH, "too narrow");
  assertEquals(popOutSize(900, 1040).width, POP_OUT_MAX_WIDTH, "too wide");
  assertEquals(popOutSize(0, 1040).width, POP_OUT_MIN_WIDTH, "global width");
  assertEquals(popOutSize(400, 1040).height, POP_OUT_HEIGHT, "phone height");
  assertEquals(popOutSize(400, 600).height, 560, "short screen");
  assertEquals(
    JSON.stringify(
      popOutPosition({ width: 400, height: 680 }, {
        availLeft: 0,
        availTop: 0,
        availWidth: 1920,
        availHeight: 1040,
      }),
    ),
    JSON.stringify({ left: 1520, top: 360 }),
    "bottom right",
  );
}

type AppWindowLike = { chromeFlags: number };
type FloatingWindow = Window & {
  gBrowser: {
    selectedTab: XULElement & { userContextId?: number };
    selectedBrowser: XULElement & {
      currentURI?: nsIURI;
      permanentKey?: object;
    };
    tabs: Array<XULElement & { linkedBrowser: { permanentKey?: object } }>;
    removeTab(tab: XULElement): void;
  };
};
type MiniWindowLike = {
  close(method?: string): void;
  returnToOriginWin(focus: boolean, method?: string): void;
};

/** Set by the "alwaysontop" window feature. */
const CHROME_ALWAYS_ON_TOP = (Ci.nsIWebBrowserChrome as unknown as {
  CHROME_ALWAYS_ON_TOP: number;
}).CHROME_ALWAYS_ON_TOP;

function alwaysOnTop(win: Window): boolean {
  const owner = (win as unknown as {
    docShell: {
      treeOwner: {
        QueryInterface(iid: unknown): {
          getInterface(iid: unknown): AppWindowLike;
        };
      };
    };
  }).docShell.treeOwner;
  const appWindow = owner.QueryInterface(Ci.nsIInterfaceRequestor)
    .getInterface(Ci.nsIAppWindow);
  return (appWindow.chromeFlags & CHROME_ALWAYS_ON_TOP) !== 0;
}

function miniWindowFor(win: FloatingWindow): MiniWindowLike | null {
  try {
    const { MiniWindowManager } = ChromeUtils.importESModule(
      "moz-src:///browser/components/miniwindow/MiniWindowManager.sys.mjs",
    ) as {
      MiniWindowManager: {
        _miniWindowForBrowser(browser: unknown): MiniWindowLike | undefined;
      };
    };
    return MiniWindowManager._miniWindowForBrowser(
      win.gBrowser.selectedBrowser,
    ) ?? null;
  } catch {
    return null;
  }
}

const PAGE = "data:text/html,<title>pop-out</title><p>chat";

function webPanel(id: string): Panel {
  return {
    id,
    type: "web",
    url: PAGE,
    width: 420,
    userAgent: false,
    userContextId: 2,
    icon: undefined,
    zoomLevel: undefined,
    extensionId: undefined,
    keepAlive: true,
  };
}

async function withPanel(
  id: string,
  body: () => Promise<void>,
): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const saved = panelSidebarData();
  const config = panelSidebarConfig();
  const selected = selectedPanelId();
  try {
    setPanelSidebarConfig({ ...config, autoUnload: false });
    setPanelSidebarData([...saved, webPanel(id)]);
    await body();
  } finally {
    controller.unloadBackgroundPanel(id);
    controller.closePanel();
    setPanelSidebarData(saved);
    setPanelSidebarConfig(config);
    if (selected) controller.openPanel(selected);
  }
}

async function popOut(id: string): Promise<PanelPopOutResult> {
  const controller = PanelNavigator.gPanelSidebar!;
  controller.openPanel(id);
  await waitFor(() => controller.isPanelLoaded(id), "panel loaded");
  const result = await controller.popOutPanel(id);
  assert(result, "a floating window opens");
  return result;
}

/** Close, then the kept app comes back to the sidebar, out of view. */
async function testPopOutAndClose(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const id = "web-panel-pop-out-close";
  await withPanel(id, async () => {
    const result = await popOut(id);
    const floating = result.window as FloatingWindow;
    console.log(`[panelPopOut] opened as ${result.kind}`);
    assert(alwaysOnTop(floating), "the window stays on top");
    assertEquals(
      floating.gBrowser.selectedTab.userContextId,
      2,
      "same container, so the same login",
    );
    await waitFor(
      () => floating.gBrowser.selectedBrowser.currentURI?.spec === PAGE,
      "the app's page loads in it",
    );
    assert(!controller.isPanelLoaded(id), "the panel itself is unloaded");
    assertEquals(selectedPanelId(), null, "the sidebar closes its panel");
    assert(
      floating.outerWidth <= 600 && floating.outerHeight >= 320,
      `phone-like size (${floating.outerWidth}x${floating.outerHeight})`,
    );

    const key = floating.gBrowser.selectedBrowser.permanentKey;
    const mini = result.kind === "mini-window" ? miniWindowFor(floating) : null;
    if (mini) mini.close("close_button");
    else floating.close();
    await waitFor(() => floating.closed, "floating window closed");
    await waitFor(
      () => controller.isPanelLoaded(id),
      "a kept app loads back in the sidebar",
    );
    assertEquals(selectedPanelId(), null, "out of view");
    assert(
      !(window as unknown as FloatingWindow).gBrowser.tabs.some((tab) =>
        tab.linkedBrowser.permanentKey === key
      ),
      "no tab is left behind",
    );
  });
}

/** "Put back" turns the app into a tab: the panel stays asleep. */
async function testPutBackAsTab(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const id = "web-panel-pop-out-put-back";
  await withPanel(id, async () => {
    const result = await popOut(id);
    const floating = result.window as FloatingWindow;
    const mini = miniWindowFor(floating);
    if (!mini) {
      console.log("[panelPopOut] no Mini Window: put back not available");
      floating.close();
      await waitFor(() => floating.closed, "closed");
      return;
    }
    const key = floating.gBrowser.selectedBrowser.permanentKey;
    mini.returnToOriginWin(false, "put_tab_back");
    await waitFor(() => floating.closed, "floating window closed");
    const main = window as unknown as FloatingWindow;
    const returned = main.gBrowser.tabs.find((tab) =>
      tab.linkedBrowser.permanentKey === key
    );
    assert(returned, "the app is a tab of the main window now");
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert(
      !controller.isPanelLoaded(id),
      "the panel does not load a second copy",
    );
    main.gBrowser.removeTab(returned);
  });
}

async function testApi(): Promise<void> {
  const api = (window as unknown as {
    floorpPanelSidebarPopOut?: (id: string) => Promise<boolean>;
  }).floorpPanelSidebarPopOut;
  assert(typeof api === "function", "window.floorpPanelSidebarPopOut exists");
  assertEquals(await api("no-such-panel"), false, "unknown panel");
}

export async function runAllTests(): Promise<void> {
  await runTests("panelPopOut.test.ts", [
    { name: "pop-out address", fn: testUrl },
    { name: "pop-out size and position", fn: testSizeAndPosition },
    { name: "API for other features", fn: testApi },
    {
      name: "pop out, then close: the kept app returns to the sidebar",
      fn: testPopOutAndClose,
    },
    { name: "put back as a tab", fn: testPutBackAsTab },
  ]);
}
