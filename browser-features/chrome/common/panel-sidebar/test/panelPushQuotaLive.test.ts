// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * R7 push traps, in the real browser: a live web panel must count as an
 * open tab for Firefox's push quota (PanelPushQuota.sys.mts), and its page
 * visit must reach history, or pushes to a sleeping app's origin are
 * dropped as "unvisited" (PushService._updateRecordAfterPush).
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

type Server = {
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

type PushRecordLike = {
  isTabOpen(): boolean;
  getLastVisit(): Promise<number>;
};

async function waitFor(check: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function withPage(check: (url: string) => Promise<void>) {
  const { HttpServer } = ChromeUtils.importESModule(
    "chrome://remote/content/server/httpd.sys.mjs",
  ) as unknown as { HttpServer: new () => Server };
  const server = new HttpServer();
  server.registerPathHandler("/chat", (_, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8", false);
    response.write("<!doctype html><title>chat</title>");
  });
  server.start(-1);
  try {
    await check(`http://127.0.0.1:${server.identity.primaryPort}/chat`);
  } finally {
    await server.stop();
  }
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

function pushRecordFor(scope: string): PushRecordLike {
  const { PushRecord } = ChromeUtils.importESModule(
    "moz-src:///dom/push/PushRecord.sys.mjs",
  ) as unknown as {
    PushRecord: new (props: Record<string, unknown>) => PushRecordLike;
  };
  return new PushRecord({
    scope,
    originAttributes: "",
    quota: 16,
    pushEndpoint: "https://push.invalid/",
  });
}

async function testLivePanelCountsAsOpenTab(): Promise<void> {
  const controller = PanelNavigator.gPanelSidebar;
  assert(controller, "panel sidebar must be initialized");
  const { PanelPushQuota } = ChromeUtils.importESModule(
    "resource://noraneko/modules/push/PanelPushQuota.sys.mjs",
  ) as unknown as { PanelPushQuota: { install(): string } };
  const result = PanelPushQuota.install();
  assert(
    result === "installed" || result === "already",
    `PushRecord still has the expected shape (got ${result})`,
  );

  await withPage(async (url) => {
    const id = "web-panel-push-quota";
    const config = panelSidebarConfig();
    const saved = panelSidebarData();
    const selected = selectedPanelId();
    const scope = new URL("/", url).href;
    try {
      setPanelSidebarConfig({ ...config, autoUnload: false });
      setPanelSidebarData([...saved, webPanel(id, url)]);
      assert(!pushRecordFor(scope).isTabOpen(), "nothing open yet");

      controller.openPanel(id);
      await waitFor(
        () =>
          (getWebPanelContentBrowser(id) as { currentURI?: nsIURI } | null)
            ?.currentURI?.spec === url,
        "panel page loaded",
      );
      // The patch reads the private state of the panel's page; Gecko must
      // still expose it (else a panel would never count).
      const top = (getWebPanelContentBrowser(id) as {
        browsingContext?: {
          usePrivateBrowsing?: unknown;
          originAttributes?: { privateBrowsingId?: unknown };
        };
      } | null)?.browsingContext;
      assertEquals(typeof top?.usePrivateBrowsing, "boolean", "private flag");
      assertEquals(top?.originAttributes?.privateBrowsingId, 0, "attributes");
      assert(
        pushRecordFor(scope).isTabOpen(),
        "a live panel counts as an open tab",
      );
      const lastVisit = await pushRecordFor(scope).getLastVisit();
      assert(
        Date.now() - lastVisit < 60_000,
        "an open panel resets the quota like an open tab",
      );

      // The page visit reaches history, so pushes to it after the panel
      // sleeps are not dropped as "unvisited".
      const { PlacesUtils } = ChromeUtils.importESModule(
        "resource://gre/modules/PlacesUtils.sys.mjs",
      ) as unknown as {
        PlacesUtils: {
          history: {
            fetch(
              url: string,
              options: { includeVisits: boolean },
            ): Promise<{ visits?: unknown[] } | null>;
          };
        };
      };
      let visits = 0;
      await waitFor(() => {
        void PlacesUtils.history.fetch(url, { includeVisits: true }).then(
          (info) => {
            visits = info?.visits?.length ?? 0;
          },
        );
        return visits > 0;
      }, "panel visit recorded in history");

      controller.unloadPanel(id);
      assertEquals(
        pushRecordFor(scope).isTabOpen(),
        false,
        "an unloaded panel no longer counts",
      );
    } finally {
      controller.unloadBackgroundPanel(id);
      controller.closePanel();
      setPanelSidebarData(saved);
      setPanelSidebarConfig(config);
      if (selected) controller.openPanel(selected);
    }
  });
}

export async function runAllTests(): Promise<void> {
  await runTests("panelPushQuota.test.ts", [
    {
      name: "a live web panel counts as an open tab for push",
      fn: testLivePanelCountsAsOpenTab,
    },
  ]);
}
