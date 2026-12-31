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
  getWebPanelContentBrowser,
  loadUriInWebPanelBrowser,
  type WebPanelBrowserElement,
} from "../utils/web-panel-browser.ts";
import { panelLiveState, panelUnread } from "../utils/panel-live-state.ts";
import { PANEL_ACTIVE_ATTR } from "../utils/web-panel-activity.ts";
import type { Panel } from "../utils/type.ts";

/**
 * A page that reports its visibility and a message counter in its title,
 * "(n) visible" / "(n) hidden", and counts up every 300 ms: a chat app whose
 * unread count grows while it is out of view.
 */
const PAGE = "data:text/html;charset=utf-8," + encodeURIComponent(
  `<!doctype html><title>pending</title><script>
let n = 1;
const show = () => { document.title = "(" + n + ") " + document.visibilityState; };
document.addEventListener("visibilitychange", show);
setInterval(() => { n++; show(); }, 300);
show();
</script>`,
);

type TitledBrowser = WebPanelBrowserElement & {
  contentTitle?: string;
  docShellIsActive?: boolean;
};

/** The process priority hint of a panel page; null when not remote. */
const priorityHintOf = (browser: TitledBrowser): boolean | null =>
  (browser as unknown as {
    frameLoader?: { remoteTab?: { priorityHint: boolean } | null } | null;
  }).frameLoader?.remoteTab?.priorityHint ?? null;

async function waitFor(check: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

function webPanel(id: string, extra: Partial<Panel> = {}): Panel {
  return {
    id,
    type: "web",
    url: PAGE,
    width: 400,
    userAgent: false,
    userContextId: 0,
    icon: undefined,
    zoomLevel: undefined,
    extensionId: undefined,
    ...extra,
  };
}

const titleOf = (id: string): string =>
  (getWebPanelContentBrowser(id) as TitledBrowser | null)?.contentTitle ?? "";
const counter = (id: string): number =>
  Number(/^\((\d+)\)/.exec(titleOf(id))?.[1] ?? 0);

async function withPanels(
  panels: Panel[],
  body: () => Promise<void>,
): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar;
  assert(controller, "panel sidebar must be initialized");
  const config = panelSidebarConfig();
  const saved = panelSidebarData();
  const selected = selectedPanelId();
  try {
    setPanelSidebarConfig({ ...config, autoUnload: false });
    controller.closePanel();
    setPanelSidebarData([...saved, ...panels]);
    await body();
  } finally {
    for (const panel of panels) controller.unloadBackgroundPanel(panel.id);
    controller.closePanel();
    setPanelSidebarData(saved);
    setPanelSidebarConfig(config);
    if (selected) controller.openPanel(selected);
  }
}

async function testHiddenPanelRunsInBackground(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const id = "web-panel-background-regression";
  await withPanels([webPanel(id)], async () => {
    controller.openPanel(id);
    await waitFor(() => titleOf(id).endsWith(" visible"), "page visible");
    const browser = getWebPanelContentBrowser(id) as TitledBrowser;
    assertEquals(browser.docShellIsActive, true, "shown panel is active");

    controller.closePanel();
    await waitFor(() => titleOf(id).endsWith(" hidden"), "page hidden");
    assertEquals(
      browser.docShellIsActive,
      false,
      "hidden panel runs like a background tab",
    );
    assertEquals(
      priorityHintOf(browser),
      false,
      "hidden panel's process may drop to background priority",
    );
    assertEquals(
      getWebPanelContentBrowser(id),
      browser,
      "hiding keeps the page loaded",
    );

    // The page keeps running and its unread count reaches the rail.
    const before = counter(id);
    await waitFor(() => counter(id) >= before + 2, "page timers keep running");
    await waitFor(
      () => panelUnread(id).count >= before + 2,
      "rail badge follows the title while hidden",
    );
    assert(
      panelLiveState(id)?.title.endsWith(" hidden"),
      "rail reads the hidden page's title",
    );

    controller.openPanel(id);
    await waitFor(() => titleOf(id).endsWith(" visible"), "visible again");
    assertEquals(browser.docShellIsActive, true, "reopened panel is active");
    assertEquals(
      priorityHintOf(browser),
      true,
      "reopened panel asks for foreground priority",
    );
  });
}

type SizedWindow = Window & {
  windowState: number;
  STATE_MINIMIZED: number;
  minimize(): void;
  restore(): void;
};

/**
 * R10: a panel shown in a window the user minimizes must stop painting like
 * a background tab, and its unread count must still reach the rail.
 */
async function testMinimizedWindowBackgroundsShownPanel(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const id = "web-panel-minimized-window";
  const win = window as unknown as SizedWindow;
  await withPanels([webPanel(id)], async () => {
    controller.openPanel(id);
    await waitFor(() => titleOf(id).endsWith(" visible"), "page visible");
    const browser = getWebPanelContentBrowser(id) as TitledBrowser;
    assertEquals(browser.docShellIsActive, true, "shown panel is active");
    try {
      win.minimize();
      await waitFor(
        () => win.windowState === win.STATE_MINIMIZED,
        "window minimized",
      );
      await waitFor(
        () => titleOf(id).endsWith(" hidden"),
        "shown panel goes hidden with its window",
      );
      assertEquals(
        browser.docShellIsActive,
        false,
        "panel in a minimized window runs like a background tab",
      );
      const before = counter(id);
      await waitFor(
        () => panelUnread(id).count >= before + 2,
        "rail badge follows the title while minimized",
      );
    } finally {
      win.restore();
    }
    await waitFor(
      () => win.windowState !== win.STATE_MINIMIZED,
      "window restored",
    );
    await waitFor(
      () => titleOf(id).endsWith(" visible"),
      "panel visible again after restore",
    );
    assertEquals(browser.docShellIsActive, true, "restored panel is active");
  });
}

async function testPreloadStartsInBackground(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const shown = "web-panel-background-shown";
  const preloaded = "web-panel-background-preloaded";
  await withPanels([webPanel(shown), webPanel(preloaded)], async () => {
    controller.openPanel(shown);
    controller.preloadPanel(controller.getPanelData(preloaded)!);
    await waitFor(
      () => titleOf(preloaded).endsWith(" hidden"),
      "preloaded page loads hidden",
    );
    const host = controller.getBrowserElement(preloaded);
    assertEquals(
      host?.getAttribute(PANEL_ACTIVE_ATTR),
      "false",
      "preloaded host is marked out of view",
    );
    await waitFor(() => titleOf(shown).endsWith(" visible"), "shown visible");

    // Switching apps swaps which one is in view.
    controller.openPanel(preloaded);
    await waitFor(
      () =>
        titleOf(preloaded).endsWith(" visible") &&
        titleOf(shown).endsWith(" hidden"),
      "switching panels swaps visibility",
    );
  });
}

async function testIdlePreloadOnlyKeptChats(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const chat = "web-panel-preload-chat";
  const feed = "web-panel-preload-feed";
  const unused = "web-panel-preload-unused";
  const pref = "floorp.panelSidebar.openedPanels";
  const savedOpened = Services.prefs.getStringPref(pref, "[]");
  try {
    await withPanels([
      webPanel(chat, { keepAlive: true }),
      webPanel(feed, { keepAlive: false }),
      webPanel(unused, { keepAlive: true }),
    ], async () => {
      Services.prefs.setStringPref(pref, JSON.stringify([chat, feed]));
      controller.preloadKeptPanels();
      await waitFor(
        () => titleOf(chat).endsWith(" hidden"),
        "kept chat app preloads, in the background",
      );
      // One more idle period would load a second panel; give it time.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert(
        !controller.isPanelLoaded(feed),
        "an app that is not kept loads only when opened",
      );
      assert(
        !controller.isPanelLoaded(unused),
        "a kept app never opened before does not preload",
      );
    });
  } finally {
    Services.prefs.setStringPref(pref, savedOpened);
  }
}

async function testPreloadWaitsForLateSidebar(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const chat = "web-panel-preload-late";
  const pref = "floorp.panelSidebar.openedPanels";
  const savedOpened = Services.prefs.getStringPref(pref, "[]");
  const box = document.getElementById("panel-sidebar-browser-box");
  assert(box, "sidebar browser box must exist");
  try {
    await withPanels([webPanel(chat, { keepAlive: true })], async () => {
      Services.prefs.setStringPref(pref, JSON.stringify([chat]));
      // As if the sidebar had not mounted yet.
      box.id = "panel-sidebar-browser-box-not-yet";
      controller.preloadKeptPanels();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert(!controller.isPanelLoaded(chat), "nothing to load into yet");
      box.id = "panel-sidebar-browser-box";
      await waitFor(
        () => titleOf(chat).endsWith(" hidden"),
        "chat app preloads once the sidebar mounts",
      );
    });
  } finally {
    box.id = "panel-sidebar-browser-box";
    Services.prefs.setStringPref(pref, savedOpened);
  }
}

async function testContainerPanelPreloadsInBackground(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const shown = "web-panel-container-shown";
  const container = "web-panel-container-preloaded";
  await withPanels([
    webPanel(shown),
    webPanel(container, { userContextId: 2 }),
  ], async () => {
    controller.openPanel(shown);
    controller.preloadPanel(controller.getPanelData(container)!);
    await waitFor(
      () => titleOf(container).endsWith(" hidden"),
      "container panel (second account) loads hidden",
    );
    // Its tab switcher has finished by now; it must not have won.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert(
      titleOf(container).endsWith(" hidden"),
      "container panel stays in the background",
    );
    const browser = getWebPanelContentBrowser(container) as TitledBrowser;
    assertEquals(browser.docShellIsActive, false, "inactive docshell");
    // Its tab switcher raised the hint; the panel must lower it again, or
    // its process stays at foreground priority (R7 measurement: Normal
    // instead of Idle).
    assertEquals(
      priorityHintOf(browser),
      false,
      "container panel's process may drop to background priority",
    );
    assertEquals(
      (browser.browsingContext as unknown as {
        originAttributes?: { userContextId?: number };
      } | null)?.originAttributes?.userContextId,
      2,
      "it really is a container tab",
    );
  });
}

type HttpServer = {
  start(port: number): void;
  stop(): Promise<void>;
  identity: { primaryPort: number };
  registerPathHandler(
    path: string,
    handler: (
      request: unknown,
      response: {
        write(html: string): void;
        setHeader(name: string, value: string, merge: boolean): void;
      },
    ) => void,
  ): void;
};

type RemoteBrowser = TitledBrowser & {
  frameLoader?: { remoteTab?: { osPid?: number } | null } | null;
};

/**
 * MED2: the priority hint against real Gecko, for a container panel:
 * hidden lowers it, shown raises it, and a shown panel whose page moves to
 * another site's process (new remote tab) still asks for the foreground.
 */
async function testPriorityHintFollowsContainerPanel(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const { HttpServer } = ChromeUtils.importESModule(
    "chrome://remote/content/server/httpd.sys.mjs",
  ) as unknown as { HttpServer: new () => HttpServer };
  const server = new HttpServer();
  server.registerPathHandler("/page", (_, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8", false);
    response.write("<!doctype html><title>page</title>");
  });
  server.start(-1);
  const port = server.identity.primaryPort;
  const first = `http://127.0.0.1:${port}/page`;
  const other = `http://localhost:${port}/page`;
  const shown = "web-panel-hint-shown";
  const id = "web-panel-hint-container";
  try {
    await withPanels([
      webPanel(shown),
      webPanel(id, { url: first, userContextId: 2 }),
    ], async () => {
      const browserOf = () => getWebPanelContentBrowser(id) as RemoteBrowser;
      controller.openPanel(id);
      await waitFor(
        () => browserOf()?.currentURI?.spec === first,
        "container panel loaded",
      );
      await waitFor(() => priorityHintOf(browserOf()) === true, "shown: on");

      controller.openPanel(shown);
      await waitFor(
        () => priorityHintOf(browserOf()) === false,
        "hidden container panel lowers its hint",
      );

      controller.openPanel(id);
      await waitFor(
        () => priorityHintOf(browserOf()) === true,
        "shown again: raised",
      );

      // Cross-site while shown: a new process and remote tab.
      const pidBefore = browserOf().frameLoader?.remoteTab?.osPid;
      loadUriInWebPanelBrowser(browserOf(), other);
      await waitFor(
        () => browserOf()?.currentURI?.spec === other,
        "cross-site page loaded",
      );
      await new Promise((resolve) => setTimeout(resolve, 500));
      const pidAfter = browserOf().frameLoader?.remoteTab?.osPid;
      assert(
        pidAfter !== undefined && pidAfter !== pidBefore,
        `the page moved to another process (${pidBefore} -> ${pidAfter})`,
      );
      assertEquals(
        priorityHintOf(browserOf()),
        true,
        "a shown panel keeps the foreground after a process switch",
      );

      controller.openPanel(shown);
      await waitFor(
        () => priorityHintOf(browserOf()) === false,
        "the new remote tab lowers its hint when hidden",
      );
    });
  } finally {
    await server.stop();
  }
}

async function testMemoryPressureKinds(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar!;
  const id = "web-panel-memory-pressure-regression";
  await withPanels([webPanel(id, { keepAlive: false })], async () => {
    controller.openPanel(id);
    await waitFor(() => !!getWebPanelContentBrowser(id), "panel loaded");
    await waitFor(() => panelLiveState(id) !== null, "rail sees it loaded");
    controller.closePanel();
    Services.obs.notifyObservers(
      null as unknown as nsISupports,
      "memory-pressure",
      "heap-minimize",
    );
    assert(
      controller.isPanelLoaded(id),
      "idle reclaim (heap-minimize) leaves hidden apps loaded",
    );
    Services.obs.notifyObservers(
      null as unknown as nsISupports,
      "memory-pressure",
      "low-memory",
    );
    assert(!controller.isPanelLoaded(id), "real low memory unloads them");
    await waitFor(
      () => panelLiveState(id) === null,
      "the rail shows the unloaded app asleep",
    );
  });
}

export async function runAllTests(): Promise<void> {
  await runTests("webPanelBackground.test.ts", [
    {
      name: "hidden panel is a background page whose badge still updates",
      fn: testHiddenPanelRunsInBackground,
    },
    {
      name: "a minimized window puts its shown panel in the background",
      fn: testMinimizedWindowBackgroundsShownPanel,
    },
    {
      name: "preloaded panel starts in the background",
      fn: testPreloadStartsInBackground,
    },
    {
      name: "idle preload loads only kept chat apps used before",
      fn: testIdlePreloadOnlyKeptChats,
    },
    {
      name: "idle preload waits for a sidebar that mounts late",
      fn: testPreloadWaitsForLateSidebar,
    },
    {
      name: "container panel preloads in the background",
      fn: testContainerPanelPreloadsInBackground,
    },
    {
      name: "a container panel's priority hint follows its view",
      fn: testPriorityHintFollowsContainerPanel,
    },
    {
      name: "only real low memory unloads hidden panels",
      fn: testMemoryPressureKinds,
    },
  ]);
}
