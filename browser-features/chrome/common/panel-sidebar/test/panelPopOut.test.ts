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
  followQuiet,
  POP_OUT_HEIGHT,
  POP_OUT_MAX_WIDTH,
  POP_OUT_MIN_WIDTH,
  popOutPanel,
  popOutPosition,
  popOutSize,
  popOutUrl,
} from "../utils/panel-pop-out.ts";
import type { Panel, PanelPopOutResult } from "../utils/type.ts";
import {
  nextPoppedOut,
  POPPED_PANEL_ATTR,
  poppedOutWindow,
} from "../utils/popped-out.ts";
import { isPanelPoppedOut } from "../utils/popped-out-state.ts";
import { rawRailSnapshot } from "../utils/rail-snapshot.ts";
import { APP_MUTES_PREF } from "../utils/app-mute.ts";
import { MOBILE_USER_AGENT } from "../utils/web-panel-user-agent.ts";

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

function testFollowQuiet(): void {
  const s = (quiet: boolean, muted: boolean, byApp: boolean) =>
    JSON.stringify(followQuiet(quiet, muted, byApp));
  const step = (toggle: boolean, mutedByApp: boolean) =>
    JSON.stringify({ toggle, mutedByApp });
  assertEquals(s(true, false, false), step(true, true), "silenced: mute");
  assertEquals(s(true, true, true), step(false, true), "already muted by it");
  assertEquals(s(true, true, false), step(false, false), "the user's mute");
  assertEquals(s(false, true, true), step(true, false), "unsilenced: unmute");
  assertEquals(s(false, true, false), step(false, false), "user's mute kept");
  assertEquals(
    s(false, false, true),
    step(false, false),
    "unmuted by hand meanwhile",
  );
}

function testPoppedOutSet(): void {
  const none = new Set<string>();
  const out = nextPoppedOut(none, { kind: "out", panelId: "a" });
  assertEquals([...out].join(), "a", "popping out counts at once");
  assertEquals(
    [...nextPoppedOut(out, { kind: "out", panelId: "a" })].join(),
    "a",
    "once",
  );
  assertEquals(
    nextPoppedOut(out, { kind: "in", panelId: "a" }).size,
    0,
    "a failed pop-out is back in the sidebar",
  );
  assertEquals(
    nextPoppedOut(out, { kind: "closed", panelId: "a" }).size,
    0,
    "its floating window closed",
  );
  assertEquals(
    nextPoppedOut(out, { kind: "closed", panelId: null }),
    out,
    "another window closed: unchanged",
  );
}

type AppWindowLike = { chromeFlags: number };
type TabLike = XULElement & {
  userContextId?: number;
  closing?: boolean;
  linkedBrowser: XULElement & {
    permanentKey?: object;
    currentURI?: nsIURI;
    audioMuted?: boolean;
    browsingContext?: { customUserAgent: string } | null;
  };
  toggleMuteAudio?(): void;
};
type BrowserWindow = Window & {
  gBrowser: {
    selectedTab: TabLike;
    selectedBrowser: TabLike["linkedBrowser"];
    tabs: TabLike[];
    addTab(url: string, options: object): TabLike;
    removeTab(tab: TabLike): void;
  };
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

const main = () => window as unknown as BrowserWindow;
const page = (marker: string) =>
  `data:text/html,<title>${marker}</title><p>chat ${marker}`;

function webPanel(id: string): Panel {
  return {
    id,
    type: "web",
    url: page(id),
    width: 420,
    userAgent: false,
    userContextId: 2,
    icon: undefined,
    zoomLevel: undefined,
    extensionId: undefined,
    keepAlive: true,
  };
}

/** Tabs, in any window, that hold this browser content. */
function tabsWithKey(key: object | undefined): TabLike[] {
  const found: TabLike[] = [];
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    for (const tab of (win as unknown as BrowserWindow).gBrowser?.tabs ?? []) {
      if (!tab.closing && tab.linkedBrowser?.permanentKey === key) {
        found.push(tab);
      }
    }
  }
  return found;
}

function floatingWindowsFor(id: string): number {
  let count = 0;
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    const w = win as unknown as Window;
    if (
      !w.closed &&
      w.document.documentElement.getAttribute(POPPED_PANEL_ATTR) === id
    ) count++;
  }
  return count;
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
    const left = poppedOutWindow(id);
    if (left) {
      left.close();
      await waitFor(() => left.closed, "leftover floating window closed");
    }
    controller.unloadBackgroundPanel(id);
    controller.closePanel();
    setPanelSidebarData(saved);
    setPanelSidebarConfig(config);
    if (selected) controller.openPanel(selected);
  }
}

type Popped = {
  result: PanelPopOutResult;
  floating: BrowserWindow;
  key?: object;
};

async function popOut(id: string): Promise<Popped> {
  const controller = PanelNavigator.gPanelSidebar!;
  controller.openPanel(id);
  await waitFor(() => controller.isPanelLoaded(id), "panel loaded");
  const result = await controller.popOutPanel(id);
  assert(result, "a floating window opens");
  const floating = result.window as BrowserWindow;
  await waitFor(
    () => floating.gBrowser.selectedBrowser.currentURI?.spec === page(id),
    "the app's page loads in it",
  );
  return {
    result,
    floating,
    key: floating.gBrowser.selectedBrowser.permanentKey,
  };
}

function closeButton(floating: Window): void {
  const button = floating.document.getElementById(
    "mini-window-close-button",
  ) as unknown as XULElement & { doCommand(): void };
  assert(button, "Mini Window has a close button");
  button.doCommand();
}

/** Close button: the kept app comes back to the sidebar, out of view. */
async function testPopOutAndClose(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const id = "web-panel-pop-out-close";
  await withPanel(id, async () => {
    const { result, floating, key } = await popOut(id);
    assertEquals(result.kind, "mini-window", "Gecko's Mini Window");
    assert(alwaysOnTop(floating), "the window stays on top");
    assertEquals(
      floating.gBrowser.selectedTab.userContextId,
      2,
      "same container, so the same login",
    );
    assert(!controller.isPanelLoaded(id), "the panel itself is unloaded");
    assertEquals(selectedPanelId(), null, "the sidebar closes its panel");
    assertEquals(poppedOutWindow(id), floating, "recorded as popped out");
    assert(isPanelPoppedOut(id), "the rail knows it runs out there");
    assertEquals(
      railButton(id)?.getAttribute("data-loaded"),
      "true",
      "the rail does not show it asleep",
    );
    assertEquals(
      rawRailSnapshot().find((entry) => entry.id === id)?.loaded,
      true,
      "nor do the Inbox and the palette",
    );
    assert(
      floating.outerWidth <= 600 && floating.outerHeight >= 320,
      `phone-like size (${floating.outerWidth}x${floating.outerHeight})`,
    );
    assert(
      !floating.document.getElementById("panel-sidebar-select-box") &&
        !floating.document.querySelector(".panel-sidebar-panel"),
      "no app rail in the floating window",
    );

    closeButton(floating);
    await waitFor(() => floating.closed, "floating window closed");
    await waitFor(
      () => controller.isPanelLoaded(id),
      "a kept app loads back in the sidebar",
    );
    assertEquals(selectedPanelId(), null, "out of view");
    assertEquals(tabsWithKey(key).length, 0, "no tab is left behind");
    assertEquals(poppedOutWindow(id), null, "no longer popped out");
    assert(!isPanelPoppedOut(id), "the rail knows it is back");
  });
}

function railButton(id: string): Element | null {
  return document.querySelector(
    `.panel-sidebar-panel[data-panel-id="${CSS.escape(id)}"]`,
  );
}

function floatingTab(floating: BrowserWindow): TabLike {
  return floating.gBrowser.selectedTab;
}

/**
 * A silenced app stays silent in the floating window, follows the mute
 * while it is there, and is handed back as it would be without it.
 */
async function testQuietFollowsPopOut(): Promise<void> {
  const id = "web-panel-pop-out-quiet";
  const savedMutes = Services.prefs.getStringPref(APP_MUTES_PREF, "{}");
  const mute = (on: boolean) =>
    Services.prefs.setStringPref(
      APP_MUTES_PREF,
      JSON.stringify(on ? { [id]: null } : {}),
    );
  try {
    await withPanel(id, async () => {
      mute(true);
      const { floating, key } = await popOut(id);
      await waitFor(
        () => floatingTab(floating).linkedBrowser.audioMuted === true,
        "silenced in the floating window",
      );
      assert(
        floatingTab(floating).hasAttribute("muted"),
        "its mute button shows it",
      );
      mute(false);
      await waitFor(
        () => floatingTab(floating).linkedBrowser.audioMuted === false,
        "unmuted with the app",
      );
      mute(true);
      await waitFor(
        () => floatingTab(floating).linkedBrowser.audioMuted === true,
        "silenced again",
      );
      const button = floating.document.getElementById(
        "mini-window-restore-button",
      ) as unknown as XULElement & { doCommand(): void };
      button.doCommand();
      await waitFor(() => floating.closed, "put back");
      await waitFor(() => tabsWithKey(key).length === 1, "as a tab");
      const tab = tabsWithKey(key)[0];
      await waitFor(
        () => tab.linkedBrowser.audioMuted === false,
        "the tab is not left muted by the app's silence",
      );
      main().gBrowser.removeTab(tab);
    });
  } finally {
    Services.prefs.setStringPref(APP_MUTES_PREF, savedMutes);
  }
}

/** A mute the user set by hand in the floating window is theirs. */
async function testHandMuteKept(): Promise<void> {
  const id = "web-panel-pop-out-hand-mute";
  await withPanel(id, async () => {
    const { floating } = await popOut(id);
    floatingTab(floating).toggleMuteAudio!();
    await new Promise((resolve) => setTimeout(resolve, 300));
    assertEquals(
      floatingTab(floating).linkedBrowser.audioMuted,
      true,
      "not unmuted by the app not being silenced",
    );
    closeButton(floating);
    await waitFor(() => floating.closed, "closed");
  });
}

/** Mobile site on or off while popped out: the floating app follows. */
async function testUserAgentFollowsPopOut(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const id = "web-panel-pop-out-agent";
  await withPanel(id, async () => {
    const { floating } = await popOut(id);
    const agent = () =>
      floatingTab(floating).linkedBrowser.browsingContext?.customUserAgent;
    assertEquals(agent() ?? "", "", "desktop agent at first");
    controller.changeUserAgent(id);
    await waitFor(() => agent() === MOBILE_USER_AGENT, "mobile agent");
    assert(!controller.isPanelLoaded(id), "no second copy in the sidebar");
    controller.changeUserAgent(id);
    await waitFor(() => agent() === "", "desktop agent again");
    closeButton(floating);
    await waitFor(() => floating.closed, "closed");
  });
}

/** While popped out, nothing in the sidebar starts a second copy. */
async function testNeverRunsTwice(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const id = "web-panel-pop-out-once";
  await withPanel(id, async () => {
    const { floating } = await popOut(id);
    controller.openPanel(id);
    controller.changePanel(id);
    controller.preloadPanel(controller.getPanelData(id)!);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert(
      !controller.isPanelLoaded(id),
      "rail click and preload load nothing",
    );
    assertEquals(selectedPanelId(), null, "the sidebar stays closed");
    const again = await controller.popOutPanel(id);
    assertEquals(again?.window, floating, "pop out again reuses the window");
    const [a, b] = await Promise.all([
      controller.popOutPanel(id),
      controller.popOutPanel(id),
    ]);
    assertEquals(a?.window ?? floating, floating, "double click: same window");
    assertEquals(b?.window ?? floating, floating, "double click: same window");
    assertEquals(floatingWindowsFor(id), 1, "one floating window");
    closeButton(floating);
    await waitFor(() => floating.closed, "closed");
  });
}

/** Alt+F4 or the taskbar: same as the close button, no stray tab. */
async function testOsCloseRestoresPanel(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const id = "web-panel-pop-out-os-close";
  await withPanel(id, async () => {
    const { floating, key } = await popOut(id);
    floating.close();
    await waitFor(() => floating.closed, "floating window closed");
    await waitFor(
      () => controller.isPanelLoaded(id),
      "a kept app loads back in the sidebar",
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    assertEquals(tabsWithKey(key).length, 0, "no hidden leftover tab");
  });
}

/** An unrelated tab of the same site does not keep the app asleep. */
async function testUnrelatedTabOfSameSite(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const id = "web-panel-pop-out-same-site";
  await withPanel(id, async () => {
    const other = main().gBrowser.addTab(page(id), {
      triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
      userContextId: 2,
      inBackground: true,
    });
    try {
      const { floating } = await popOut(id);
      closeButton(floating);
      await waitFor(() => floating.closed, "closed");
      await waitFor(
        () => controller.isPanelLoaded(id),
        "the kept app comes back despite the other tab",
      );
      assert(!other.closing && other.isConnected, "the other tab is untouched");
    } finally {
      if (other.isConnected) main().gBrowser.removeTab(other);
    }
  });
}

/** "Put back" turns the app into a tab: the panel stays asleep. */
async function testPutBackAsTab(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const id = "web-panel-pop-out-put-back";
  await withPanel(id, async () => {
    const { floating, key } = await popOut(id);
    const button = floating.document.getElementById(
      "mini-window-restore-button",
    ) as unknown as XULElement & { doCommand(): void };
    assert(button, "Mini Window has a put-back button");
    button.doCommand();
    await waitFor(() => floating.closed, "floating window closed");
    const returned = tabsWithKey(key);
    assertEquals(returned.length, 1, "the app is one tab of a window now");
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert(
      !controller.isPanelLoaded(id),
      "the panel does not load a second copy",
    );
    main().gBrowser.removeTab(returned[0]);
  });
}

/**
 * The main window closing (or the browser quitting, same handler): the
 * floating app is closed, not handed back as a tab the session would save.
 */
async function testOriginClosingDoesNotSaveTab(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const id = "web-panel-pop-out-shutdown";
  await withPanel(id, async () => {
    const { floating, key } = await popOut(id);
    // What SessionStore dispatches when a window starts closing.
    const event = new Event("SSWindowClosing", { bubbles: true });
    (main() as Window).dispatchEvent(event);
    await waitFor(() => floating.closed, "floating window closed");
    await new Promise((resolve) => setTimeout(resolve, 800));
    assertEquals(tabsWithKey(key).length, 0, "not handed back as a tab");
    const { SessionStore } = ChromeUtils.importESModule(
      "moz-src:///browser/components/sessionstore/SessionStore.sys.mjs",
    ) as { SessionStore: { getWindowState(win: Window): unknown } };
    const state = SessionStore.getWindowState(window) as {
      windows: Array<{ tabs: unknown[] }>;
    };
    assert(
      !JSON.stringify(state.windows[0].tabs).includes(id),
      "the session has no tab of the app",
    );
  });
}

/** A link the chat opens in a new tab goes to the main window. */
async function testNewTabsGoToMainWindow(): Promise<void> {
  const id = "web-panel-pop-out-links";
  await withPanel(id, async () => {
    const { floating } = await popOut(id);
    const before = main().gBrowser.tabs.length;
    floating.gBrowser.addTab("data:text/html,<title>link</title>", {
      triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
      userContextId: 2,
    });
    await waitFor(
      () => main().gBrowser.tabs.length === before + 1,
      "the link opens in the main window",
    );
    assertEquals(floating.gBrowser.tabs.length, 1, "the chat stays alone");
    const link = main().gBrowser.tabs.find((tab) =>
      tab.linkedBrowser.currentURI?.spec?.includes("link")
    ) ?? main().gBrowser.selectedTab;
    closeButton(floating);
    await waitFor(() =>
      floating.closed, "closed");
    main().gBrowser.removeTab(link);
  });
}

type RailWindow = Window & {
  floorpPanelSidebarPopOut?: (id: string) => Promise<boolean>;
  floorpPanelSidebarSnapshot?: () => Array<{ id: string }>;
  OpenBrowserWindow?: () => Window;
};

/**
 * N1: popped out from window B, B then closed. A's kept copy, dropped at
 * pop-out, loads back once the floating window is gone.
 */
async function testSourceWindowClosedRestoresOthers(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const id = "web-panel-pop-out-two-windows";
  await withPanel(id, async () => {
    controller.openPanel(id);
    await waitFor(() => controller.isPanelLoaded(id), "loaded in window A");
    controller.closePanel();
    const other = (window as RailWindow).OpenBrowserWindow!() as RailWindow;
    try {
      await waitFor(
        () =>
          !!other.floorpPanelSidebarSnapshot?.().some((entry) =>
            entry.id === id
          ),
        "window B knows the app",
      );
      assertEquals(
        await other.floorpPanelSidebarPopOut!(id),
        true,
        "popped out from window B",
      );
      const floating = poppedOutWindow(id);
      assert(floating, "floating window open");
      assert(!controller.isPanelLoaded(id), "window A dropped its copy");
      other.close();
      await waitFor(() => other.closed, "window B closed");
      await waitFor(() => floating!.closed, "the floating app ends with B");
      await waitFor(
        () => controller.isPanelLoaded(id),
        "window A loads its kept copy back",
      );
      assertEquals(selectedPanelId(), null, "out of view");
    } finally {
      if (!other.closed) other.close();
    }
  });
}

/** N2: Mini Window fails to open; the copies dropped come back. */
async function testFailedPopOutRestores(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const id = "web-panel-pop-out-fails";
  await withPanel(id, async () => {
    controller.openPanel(id);
    await waitFor(() => controller.isPanelLoaded(id), "loaded");
    controller.closePanel();
    const before = main().gBrowser.tabs.length;
    const result = await popOutPanel(controller.getPanelData(id)!, {
      window: window as unknown as Parameters<typeof popOutPanel>[1]["window"],
      currentUrl: () => null,
      miniWindow: () => ({
        manager: { popTab: () => Promise.reject(new Error("no window")) },
        utils: null,
      }),
    });
    assertEquals(result, null, "nothing opened");
    await waitFor(
      () => controller.isPanelLoaded(id),
      "the kept copy loads back",
    );
    assertEquals(main().gBrowser.tabs.length, before, "no stray tab");
    assertEquals(poppedOutWindow(id), null, "not recorded as popped out");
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
    { name: "popped-out set", fn: testPoppedOutSet },
    { name: "following the quiet state", fn: testFollowQuiet },
    {
      name: "pop out, then close: the kept app returns to the sidebar",
      fn: testPopOutAndClose,
    },
    { name: "a popped-out app never runs twice", fn: testNeverRunsTwice },
    { name: "Alt+F4 restores the panel", fn: testOsCloseRestoresPanel },
    {
      name: "an unrelated tab of the same site does not block the return",
      fn: testUnrelatedTabOfSameSite,
    },
    { name: "put back as a tab", fn: testPutBackAsTab },
    {
      name: "main window closing does not save the app as a tab",
      fn: testOriginClosingDoesNotSaveTab,
    },
    { name: "new tabs go to the main window", fn: testNewTabsGoToMainWindow },
    {
      name: "closing the window it was popped from restores other windows",
      fn: testSourceWindowClosedRestoresOthers,
    },
    {
      name: "a failed pop-out restores the copies",
      fn: testFailedPopOutRestores,
    },
    {
      name: "a silenced app stays silent popped out",
      fn: testQuietFollowsPopOut,
    },
    { name: "a hand-set mute is kept", fn: testHandMuteKept },
    {
      name: "the mobile site follows a popped-out app",
      fn: testUserAgentFollowsPopOut,
    },
  ]);
}
