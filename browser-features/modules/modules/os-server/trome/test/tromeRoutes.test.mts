// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * The `/trome` routes, called through a real Router. First against a fake
 * app bar (validation, errors, chrome-eval gate), then against this test
 * window's real sidebar with a web panel on a local page: list, open, load
 * out of view and attach (TabManagerServices.attachToBrowser is agent A1's;
 * a shim stands in where the build lacks it), mute, sleep, focus, and the
 * "trome-unread-changed" notification.
 */

import { createApi, Router } from "../../router.sys.mts";
import type { Context } from "../../router.sys.mts";
import { registerTromeRoutes, toTromeApp } from "../routes.sys.mts";
import {
  defaultTromeDeps,
  evalInChrome,
  findRailWindow,
  toJsonSafe,
} from "../host.sys.mts";
import { CHROME_EVAL_PREF } from "../defines.ts";
import type {
  AttachOptions,
  RailEntryDetails,
  RailWindow,
  TromeApp,
  TromeRouteDeps,
  TromeStatus,
} from "../types.ts";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../../../chrome/test/utils/test_harness.ts";

type Reply = { status: number; body: Record<string, unknown> & unknown };

function makeRouter(deps: Partial<TromeRouteDeps>): Router {
  const router = new Router();
  registerTromeRoutes(createApi(router), { ...defaultTromeDeps, ...deps });
  return router;
}

async function call(
  router: Router,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<Reply> {
  const match = router.match(method, path);
  if (!match) return { status: 404, body: { error: "no route" } };
  const text = body === undefined ? "" : JSON.stringify(body);
  const ctx: Context = {
    method,
    pathname: path,
    searchParams: new URLSearchParams(),
    headers: {},
    body: new TextEncoder().encode(text),
    params: match.params,
    json: (() => (text ? JSON.parse(text) : null)) as Context["json"],
  };
  const result = await match.handler(ctx) as {
    status?: number;
    body?: unknown;
  };
  return {
    status: result.status ?? 200,
    body: (result.body ?? {}) as Reply["body"],
  };
}

const entry = (id: string, extra: Partial<RailEntryDetails> = {}) => ({
  id,
  url: "https://chat.example/",
  title: "",
  container: "",
  loaded: false,
  keepAlive: false,
  unreadCount: 0,
  unreadDot: false,
  muted: false,
  mutedUntil: null,
  poppedOut: false,
  selected: false,
  ...extra,
});

/** A fake app bar that records what the routes ask of it. */
function fakeRail(apps: RailEntryDetails[]) {
  const calls: string[] = [];
  const rail = {
    floorpPanelSidebarAppDetails: () => apps,
    floorpPanelSidebarOpen: (id: string) => {
      calls.push(`open:${id}`);
      return true;
    },
    floorpPanelSidebarMuteApp: (id: string, d: string) => {
      calls.push(`mute:${id}:${d}`);
      return true;
    },
    floorpPanelSidebarUnmuteApp: (id: string) => {
      calls.push(`unmute:${id}`);
      return true;
    },
    floorpPanelSidebarIsFocusMode: () => false,
    floorpPanelSidebarStartFocus: (m: number) => calls.push(`focus:${m}`),
    floorpPanelSidebarStopFocus: () => calls.push("focus:stop"),
    floorpPanelSidebarSleepAll: () => 2,
    floorpPanelSidebarSleepAllChats: () => 5,
  } as unknown as RailWindow;
  return { rail, calls };
}

// -- Pure ---------------------------------------------------------------------

function testToTromeApp(): void {
  const app = toTromeApp(entry("zalo", { loaded: true, unreadCount: 3 }));
  assertEquals(app.sleeping, false, "loaded is awake");
  assertEquals(app.unreadCount, 3, "count");
  assertEquals(toTromeApp(entry("x")).sleeping, true, "not loaded sleeps");
  assertEquals(
    Object.keys(app).sort().join(),
    "container,id,keepAlive,loaded,muted,mutedUntil,poppedOut,selected,sleeping,title,unreadCount,unreadDot,url",
    "contract fields (plus mutedUntil, selected)",
  );
}

function testToJsonSafe(): void {
  assertEquals(toJsonSafe(undefined), null, "undefined");
  assertEquals(
    JSON.stringify(toJsonSafe({ a: [1, "b"] })),
    '{"a":[1,"b"]}',
    "plain data",
  );
  assertEquals(toJsonSafe(10n), "10", "bigint");
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  assertEquals(toJsonSafe(cyclic), "[object Object]", "cycles as text");
}

// -- Fake app bar -------------------------------------------------------------

async function testErrorsAndValidation(): Promise<void> {
  const none = makeRouter({ railWindow: () => null });
  assertEquals((await call(none, "GET", "/trome/apps")).status, 503, "no bar");

  const { rail, calls } = fakeRail([entry("zalo")]);
  const router = makeRouter({ railWindow: () => rail });
  assertEquals(
    (await call(router, "POST", "/trome/apps/nope/open")).status,
    404,
    "unknown app",
  );
  assertEquals(
    (await call(router, "POST", "/trome/apps/zalo/mute", { until: "week" }))
      .status,
    400,
    "bad mute duration",
  );
  await call(router, "POST", "/trome/apps/zalo/mute", { until: "hour" });
  await call(router, "POST", "/trome/apps/zalo/mute", { until: "off" });
  assertEquals(
    (await call(router, "POST", "/trome/focus", { minutes: -3 })).status,
    400,
    "bad minutes",
  );
  await call(router, "POST", "/trome/focus", { minutes: 25 });
  await call(router, "POST", "/trome/focus", { stop: true });
  assertEquals(
    calls.join(),
    "mute:zalo:hour,unmute:zalo,focus:25,focus:stop",
    "what the bar was asked",
  );
  assertEquals(
    (await call(router, "POST", "/trome/sleep-all", { includeChats: true }))
      .body.count,
    5,
    "includeChats sleeps chat apps too",
  );
  assertEquals(
    (await call(router, "POST", "/trome/sleep-all")).body.count,
    2,
    "default sleep-all",
  );
}

async function testAttachWithoutA1(): Promise<void> {
  const { rail } = fakeRail([entry("zalo")]);
  const router = makeRouter({ railWindow: () => rail, tabManager: () => ({}) });
  assertEquals(
    (await call(router, "POST", "/trome/apps/zalo/attach")).status,
    501,
    "a build without attachToBrowser says so",
  );
}

async function testChromeEvalGate(): Promise<void> {
  let on = false;
  const router = makeRouter({
    boolPref: (name, fallback) => name === CHROME_EVAL_PREF ? on : fallback,
  });
  const off = await call(router, "POST", "/trome/chrome-eval", { code: "1+1" });
  assertEquals(off.status, 403, "off by default");
  on = true;
  const two = await call(router, "POST", "/trome/chrome-eval", {
    code: "1 + 1",
  });
  assertEquals(two.status, 200, "on");
  assertEquals(two.body.result, 2, "completion value");
  const chrome = await call(router, "POST", "/trome/chrome-eval", {
    code: "typeof gBrowser + ':' + typeof Services.prefs",
  });
  assertEquals(
    chrome.body.result,
    "object:object",
    "runs with the browser window as its global",
  );
  const asyncResult = await call(router, "POST", "/trome/chrome-eval", {
    code: "(async () => { await null; return { n: 7 }; })()",
  });
  assertEquals(
    JSON.stringify(asyncResult.body.result),
    '{"n":7}',
    "promises are awaited",
  );
  const thrown = await call(router, "POST", "/trome/chrome-eval", {
    code: "throw new TypeError('boom')",
  });
  assertEquals(thrown.status, 500, "a throw is a 500");
  assert(String(thrown.body.error).includes("boom"), "with the message");
  assertEquals(
    (await call(router, "POST", "/trome/chrome-eval", {})).status,
    400,
    "code required",
  );
}

async function testStatus(): Promise<void> {
  const router = makeRouter({ claudeWindowId: () => "42" });
  const reply = await call(router, "GET", "/trome/status");
  const status = reply.body as unknown as TromeStatus;
  assertEquals(reply.status, 200, "status");
  assertEquals(status.version, Services.appinfo.version, "version");
  assert(typeof status.buildId === "string", "buildId");
  assert(status.osApi.port > 0, "port");
  assertEquals(status.chromeEval, false, "chrome-eval off by default");
  assertEquals(status.claudeWindow.windowId, "42", "Claude window id");
  assertEquals(status.appBar, true, "this window has the app bar");
}

async function testEvalInChromeDirect(): Promise<void> {
  assertEquals(await evalInChrome("[1, 2].length", null), 2, "no window");
}

// -- Real app bar -------------------------------------------------------------

const PAGE = "data:text/html;charset=utf-8," + encodeURIComponent(
  `<!doctype html><title>Trome test app</title><p id=hello>hello</p>`,
);
const PANEL_ID = "trome-routes-test-panel";

async function waitFor(check: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

const DATA_PREF = "floorp.panelSidebar.data";
const CONFIG_PREF = "floorp.panelSidebar.config";

/**
 * Adds a web panel on a local page through the app bar's own prefs (this
 * test is bundled apart from the sidebar's modules, so it drives the window
 * only through its prefs and its published API), then restores both prefs.
 */
async function withTestPanel(
  body: (router: Router, rail: RailWindow, attached: XULBrowserElement[]) =>
    Promise<void>,
): Promise<void> {
  const rail = findRailWindow();
  assert(rail, "the test window publishes the app bar");
  const savedData = Services.prefs.getStringPref(DATA_PREF, "");
  const savedConfig = Services.prefs.getStringPref(CONFIG_PREF, "");
  const attached: XULBrowserElement[] = [];
  const router = makeRouter({
    tabManager: () => ({
      attachToBrowser: (browser: XULBrowserElement, _o?: AttachOptions) => {
        attached.push(browser);
        return `test-instance-${attached.length}`;
      },
    }),
  });
  try {
    const config = savedConfig ? JSON.parse(savedConfig) : {};
    Services.prefs.setStringPref(
      CONFIG_PREF,
      JSON.stringify({ ...config, autoUnload: false }),
    );
    const data = savedData ? JSON.parse(savedData) : { data: [] };
    Services.prefs.setStringPref(
      DATA_PREF,
      JSON.stringify({
        ...data,
        data: [...(data.data ?? []), {
          id: PANEL_ID,
          type: "web",
          url: PAGE,
          width: 400,
          userAgent: false,
          userContextId: 0,
        }],
      }),
    );
    await waitFor(
      () =>
        rail.floorpPanelSidebarAppDetails?.().some((a) => a.id === PANEL_ID) ??
          false,
      "the app bar lists the test panel",
    );
    await body(router, rail, attached);
  } finally {
    rail.floorpPanelSidebarUnmuteApp?.(PANEL_ID);
    rail.floorpPanelSidebarStopFocus?.();
    rail.floorpPanelSidebarSleep?.(PANEL_ID);
    if (savedData) Services.prefs.setStringPref(DATA_PREF, savedData);
    else Services.prefs.clearUserPref(DATA_PREF);
    if (savedConfig) Services.prefs.setStringPref(CONFIG_PREF, savedConfig);
    else Services.prefs.clearUserPref(CONFIG_PREF);
  }
}

const appOf = async (router: Router): Promise<TromeApp | undefined> =>
  ((await call(router, "GET", "/trome/apps")).body as unknown as TromeApp[])
    .find((app) => app.id === PANEL_ID);

async function testLiveAppBar(): Promise<void> {
  await withTestPanel(async (router, rail, attached) => {
    const listed = await appOf(router);
    assert(listed, "the new panel is listed");
    assertEquals(listed.sleeping, true, "not loaded yet");
    assertEquals(listed.url, PAGE, "its url");

    // Attach loads it out of view, then hands its page browser over.
    const reply = await call(router, "POST", `/trome/apps/${PANEL_ID}/attach`);
    assertEquals(reply.status, 200, `attach: ${JSON.stringify(reply.body)}`);
    assertEquals(reply.body.instanceId, "test-instance-1", "instance id");
    assertEquals(
      attached[0],
      rail.floorpPanelSidebarContentBrowser?.(PANEL_ID),
      "the panel's own content browser",
    );
    await waitFor(
      () =>
        (attached[0] as XULBrowserElement & { contentTitle?: string })
          .contentTitle === "Trome test app",
      "the local page loaded in the attached browser",
    );
    assertEquals((await appOf(router))?.selected, false, "still out of view");

    // Open shows it.
    const opened = await call(router, "POST", `/trome/apps/${PANEL_ID}/open`);
    assertEquals(opened.body.ok, true, "open");
    assertEquals((await appOf(router))?.selected, true, "shown");

    // Mute and unmute.
    await call(router, "POST", `/trome/apps/${PANEL_ID}/mute`, {
      until: "hour",
    });
    const muted = await appOf(router);
    assertEquals(muted?.muted, true, "muted");
    assert((muted?.mutedUntil ?? 0) > Date.now(), "until a time");
    await call(router, "POST", `/trome/apps/${PANEL_ID}/mute`, {
      until: "off",
    });
    assertEquals((await appOf(router))?.muted, false, "unmuted");

    // Focus mode on and off.
    const focus = await call(router, "POST", "/trome/focus", { minutes: 25 });
    assertEquals(focus.body.focusMode, true, "focus on");
    const unfocus = await call(router, "POST", "/trome/focus", { stop: true });
    assertEquals(unfocus.body.focusMode, false, "focus off");

    // Sleep the shown app.
    await waitFor(
      () =>
        rail.floorpPanelSidebarAppDetails?.().some((a) =>
          a.id === PANEL_ID && a.loaded
        ) ?? false,
      "live state read",
    );
    const slept = await call(router, "POST", `/trome/apps/${PANEL_ID}/sleep`);
    assertEquals(slept.body.ok, true, "sleep");
    await waitFor(
      () => rail.floorpPanelSidebarContentBrowser?.(PANEL_ID) == null,
      "its browser is gone",
    );
    const asleep = await appOf(router);
    assertEquals(asleep?.selected, false, "closed");
    await waitFor(
      () =>
        !(rail.floorpPanelSidebarAppDetails?.().find((a) => a.id === PANEL_ID)
          ?.loaded ?? true),
      "listed asleep",
    );
  });
}

async function testUnreadNotification(): Promise<void> {
  await withTestPanel(async (router, rail) => {
    const seen: string[] = [];
    const observer = {
      observe(_s: unknown, _t: string, data: string) {
        seen.push(data);
      },
    };
    Services.obs.addObserver(observer, "trome-unread-changed");
    try {
      await call(router, "POST", `/trome/apps/${PANEL_ID}/open`);
      await waitFor(
        () => !!rail.floorpPanelSidebarContentBrowser?.(PANEL_ID),
        "panel loaded",
      );
      const browser = rail.floorpPanelSidebarContentBrowser!(PANEL_ID)!;
      await waitFor(
        () =>
          (browser as XULBrowserElement & { contentTitle?: string })
            .contentTitle === "Trome test app",
        "page loaded",
      );
      browser.loadURI(
        Services.io.newURI(
          "data:text/html;charset=utf-8," +
            encodeURIComponent("<title>(3) Trome test app</title>"),
        ),
        {
          triggeringPrincipal: Services.scriptSecurityManager
            .getSystemPrincipal(),
        },
      );
      await waitFor(
        () => seen.some((d) => JSON.parse(d).id === PANEL_ID),
        "trome-unread-changed fired",
      );
      const change = JSON.parse(
        seen.find((d) => JSON.parse(d).id === PANEL_ID)!,
      );
      assertEquals(
        JSON.stringify(change),
        JSON.stringify({ id: PANEL_ID, unreadCount: 3, unreadDot: false }),
        "JSON data of the change",
      );
      const app = await appOf(router);
      assertEquals(app?.unreadCount, 3, "apps list reports the count");
    } finally {
      Services.obs.removeObserver(observer, "trome-unread-changed");
    }
  });
}

const tests: TestCase[] = [
  { name: "toTromeApp shape", fn: testToTromeApp },
  { name: "toJsonSafe", fn: testToJsonSafe },
  { name: "errors and validation", fn: testErrorsAndValidation },
  { name: "attach without attachToBrowser", fn: testAttachWithoutA1 },
  { name: "chrome-eval 403 / 200", fn: testChromeEvalGate },
  { name: "status", fn: testStatus },
  { name: "evalInChrome without window", fn: testEvalInChromeDirect },
  {
    name: "live app bar: list/attach/open/mute/focus/sleep",
    fn: testLiveAppBar,
  },
  { name: "unread change notification", fn: testUnreadNotification },
];

export async function runAllTests(): Promise<void> {
  await runTests("tromeRoutes.test.mts", tests);
}
