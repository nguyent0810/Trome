// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * MED1: a real service worker's clients.openWindow(), from a real
 * notificationclick, against real Gecko (ClientOpenWindowUtils). The OS
 * notification is replaced by a stand-in alerts service that clicks at
 * once; everything else is Gecko's own path: push event, showNotification,
 * notificationclick, openWindow, BrowserDOMWindow.createContentWindow.
 */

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
import type { Panel } from "../utils/type.ts";

type Request = { queryString: string };
type Response = {
  write(text: string): void;
  setHeader(name: string, value: string, merge: boolean): void;
};
type HttpServer = {
  start(port: number): void;
  stop(): Promise<void>;
  identity: { primaryPort: number };
  registerPathHandler(
    path: string,
    handler: (request: Request, response: Response) => void,
  ): void;
};

const PAGE = `<!doctype html><title>loading</title><script>
navigator.serviceWorker.register("/sw.js")
  .then(() => navigator.serviceWorker.ready)
  .then(() => { document.title = "ready"; },
        (e) => { document.title = "failed " + e; });
</script>`;

const WORKER = `
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(clients.claim()));
self.addEventListener("push", (e) =>
  e.waitUntil(self.registration.showNotification("Trome test")));
const report = (text) => fetch("/report?r=" + encodeURIComponent(text));
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(clients.openWindow("/target#chat-42").then(
    (client) => report(client ? "client " + client.url : "null"),
    (error) => report("rejected " + error.name),
  ));
});
`;

async function waitFor(check: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

/** An alerts service that "clicks" every notification it is asked to show. */
function installClickingAlerts(): { shown(): number; restore(): void } {
  const registrar = Components.manager.QueryInterface!(
    Ci.nsIComponentRegistrar,
  ) as unknown as {
    contractIDToCID(contract: string): unknown;
    registerFactory(
      cid: unknown,
      name: string,
      contract: string | null,
      factory: unknown,
    ): void;
    unregisterFactory(cid: unknown, factory: unknown): void;
  };
  const contract = "@mozilla.org/alerts-service;1";
  const originalCID = registrar.contractIDToCID(contract);
  const mockCID = Components.ID("{5d0b6c62-3f0e-4a57-9c0b-7e4f1a2b9d31}");
  let shown = 0;
  const click = (callbacks: {
    onAlertShow?(): void;
    onAlertClick(): void;
  }) =>
    setTimeout(() => {
      try {
        callbacks.onAlertShow?.();
      } catch {
        // Optional.
      }
      callbacks.onAlertClick();
    }, 50);
  const mock = {
    QueryInterface: ChromeUtils.generateQI(["nsIAlertsService"]),
    showAlertWithCallbacks(_alert: unknown, callbacks: {
      onAlertShow?(): void;
      onAlertClick(): void;
    }) {
      shown++;
      click(callbacks);
    },
    showAlert(alert: { cookie?: string }, listener?: {
      observe(s: unknown, t: string, d: string): void;
    }) {
      shown++;
      setTimeout(
        () => listener?.observe(null, "alertclickcallback", alert.cookie ?? ""),
        50,
      );
    },
    showAlertNotification() {},
    closeAlert() {},
    getHistory() {
      return [];
    },
    teardown() {},
    pbmTeardown() {},
  };
  const factory = {
    createInstance(iid: unknown) {
      return (mock.QueryInterface as unknown as (iid: unknown) => unknown)(
        iid,
      );
    },
  };
  registrar.registerFactory(mockCID, "Trome test alerts", contract, factory);
  return {
    shown: () => shown,
    restore() {
      registrar.registerFactory(originalCID, "", contract, null);
      registrar.unregisterFactory(mockCID, factory);
    },
  };
}

function webPanel(id: string, url: string): Panel {
  return {
    id,
    type: "web",
    url,
    width: 400,
    userAgent: false,
    userContextId: 0,
    icon: undefined,
    zoomLevel: undefined,
    extensionId: undefined,
  };
}

async function testWorkerWindowsOpenTheirPanel(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar;
  assert(controller, "panel sidebar must be initialized");
  const { HttpServer } = ChromeUtils.importESModule(
    "chrome://remote/content/server/httpd.sys.mjs",
  ) as unknown as { HttpServer: new () => HttpServer };
  const reports: string[] = [];
  const server = new HttpServer();
  const serve = (path: string, type: string, body: string) =>
    server.registerPathHandler(path, (_, response) => {
      response.setHeader("Content-Type", type, false);
      response.write(body);
    });
  serve("/page", "text/html; charset=utf-8", PAGE);
  serve("/sw.js", "text/javascript", WORKER);
  serve("/target", "text/html; charset=utf-8", "<title>target</title>");
  server.registerPathHandler("/report", (request, response) => {
    reports.push(decodeURIComponent(request.queryString.replace(/^r=/, "")));
    response.write("ok");
  });
  server.start(-1);
  const origin = `http://127.0.0.1:${server.identity.primaryPort}`;
  const principal = Services.scriptSecurityManager.createContentPrincipal(
    Services.io.newURI(origin),
    {},
  );
  Services.perms.addFromPrincipal(
    principal,
    "desktop-notification",
    Services.perms.ALLOW_ACTION ?? 1,
  );
  const alerts = installClickingAlerts();
  const notifier = Cc["@mozilla.org/push/Notifier;1"].getService(
    Ci.nsIPushNotifier,
  ) as unknown as {
    notifyPush(scope: string, principal: unknown, id: string): Promise<void>;
  };
  const id = "web-panel-worker-window";
  const other = "web-panel-worker-window-other";
  const config = panelSidebarConfig();
  const saved = panelSidebarData();
  const selected = selectedPanelId();
  const pageOf = () =>
    getWebPanelContentBrowser(id) as
      | { currentURI?: nsIURI; contentTitle?: string }
      | null;
  const tabs = () =>
    (window as unknown as { gBrowser: { tabs: unknown[] } })
      .gBrowser.tabs.length;
  try {
    setPanelSidebarConfig({ ...config, autoUnload: false });
    setPanelSidebarData([
      ...saved,
      webPanel(id, `${origin}/page`),
      webPanel(other, "about:blank"),
    ]);
    controller.openPanel(id);
    await waitFor(
      () => pageOf()?.contentTitle === "ready",
      "the panel page registered its worker",
    );
    controller.openPanel(other);

    // 1. Panel loaded, hidden: the worker's window is the panel's page.
    const tabsBefore = tabs();
    await notifier.notifyPush(`${origin}/`, principal, "trome-1");
    await waitFor(() => reports.length >= 1, "worker reported openWindow");
    assertEquals(alerts.shown(), 1, "the site showed its notification");
    assertEquals(
      reports[0],
      `client ${origin}/target#chat-42`,
      "openWindow resolved with the panel's page at the requested address",
    );
    assertEquals(tabs(), tabsBefore, "no new tab");
    assertEquals(selectedPanelId(), id, "the panel is shown");
    assertEquals(
      pageOf()?.currentURI?.spec,
      `${origin}/target#chat-42`,
      "the panel shows the chat the notification was about",
    );

    // 2. Panel asleep: it opens; the worker gets no window and no tab opens.
    controller.openPanel(other);
    controller.unloadBackgroundPanel(id);
    assert(!controller.isPanelLoaded(id), "asleep");
    await notifier.notifyPush(`${origin}/`, principal, "trome-2");
    await waitFor(() => reports.length >= 2, "worker reported again");
    assert(
      reports[1].startsWith("rejected"),
      `openWindow settles without a window (got ${reports[1]})`,
    );
    assertEquals(tabs(), tabsBefore, "still no new tab");
    assertEquals(selectedPanelId(), id, "the sleeping panel is shown");
    assert(controller.isPanelLoaded(id), "and loading");
  } finally {
    alerts.restore();
    Services.perms.removeFromPrincipal(principal, "desktop-notification");
    controller.unloadBackgroundPanel(id);
    controller.unloadBackgroundPanel(other);
    controller.closePanel();
    setPanelSidebarData(saved);
    setPanelSidebarConfig(config);
    if (selected) controller.openPanel(selected);
    try {
      const { ServiceWorkerCleanUp } = ChromeUtils.importESModule(
        "resource://gre/modules/ServiceWorkerCleanUp.sys.mjs",
      ) as unknown as {
        ServiceWorkerCleanUp: {
          removeFromPrincipal(p: unknown): Promise<void>;
        };
      };
      await ServiceWorkerCleanUp.removeFromPrincipal(principal);
    } catch {
      // Best effort.
    }
    await server.stop();
  }
}

export async function runAllTests(): Promise<void> {
  await runTests("pushOpenWindowLive.test.ts", [
    {
      name: "a real worker's openWindow opens its web panel",
      fn: testWorkerWindowsOpenTheirPanel,
    },
  ]);
}
