// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * The `/trome` routes, called through a real Router. First against fake app
 * bars (validation, errors, window choice, merge, chrome-eval), then against
 * this test window's real sidebar with a container web panel on a local
 * page and auto-unload on: list, load out of view and attach
 * (TabManagerServices.attachToBrowser is agent A1's; a shim stands in where
 * the build lacks it), the hold that keeps it awake until the instance
 * ends, open, mute, focus, sleep, and "trome-unread-changed".
 */

import { createApi, Router } from "../../router.sys.mts";
import type { Context } from "../../router.sys.mts";
import {
  capResult,
  MAX_EVAL_RESULT_CHARS,
  mergeApps,
  registerTromeRoutes,
  toTromeApp,
} from "../routes.sys.mts";
import {
  defaultTromeDeps,
  describeError,
  evalInChrome,
  findRailWindow,
  findRailWindows,
  heldInstances,
  toJsonSafe,
  windowForApp,
  wrapAsync,
} from "../host.sys.mts";
import {
  CHROME_EVAL_PREF,
  CLAUDE_WINDOW_ATTR,
  OS_INSTANCE_DESTROYED_TOPIC,
  UNREAD_CHANGED_TOPIC,
} from "../defines.ts";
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

const json = (value: unknown) => JSON.stringify(value);

const entry = (
  id: string,
  extra: Partial<RailEntryDetails> = {},
): RailEntryDetails => ({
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
  held: false,
  ...extra,
});

/** A fake app bar that records what the routes ask of it. */
function fakeRail(
  apps: RailEntryDetails[],
  extra: Partial<RailWindow> = {},
) {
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
    floorpPanelSidebarContentBrowser: () => null,
    floorpPanelSidebarLoad: (id: string) => {
      calls.push(`load:${id}`);
      return false;
    },
    ...extra,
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
    "container,held,id,keepAlive,loaded,muted,mutedUntil,poppedOut,selected,sleeping,title,unreadCount,unreadDot,url",
    "contract fields (plus mutedUntil, selected, held)",
  );
}

function testMergeApps(): void {
  const recent = [entry("zalo", { selected: true }), entry("mail")];
  const owner = [
    entry("zalo", { loaded: true, unreadCount: 4, title: "(4) Zalo" }),
    entry("mail", { held: true }),
  ];
  const merged = mergeApps([recent, owner]);
  assertEquals(merged[0].loaded, true, "loaded in any window");
  assertEquals(merged[0].unreadCount, 4, "count from the loaded window");
  assertEquals(merged[0].selected, true, "selected in the recent window");
  assertEquals(merged[1].sleeping, true, "asleep everywhere");
  assertEquals(merged[1].held, true, "held anywhere");
  assertEquals(mergeApps([]).length, 0, "no windows");
}

function testWindowForApp(): void {
  const browser = {} as XULBrowserElement;
  const recent = fakeRail([]).rail;
  const owner = fakeRail([], { floorpPanelPreloadOwner: true }).rail;
  const loaded = fakeRail([], {
    floorpPanelSidebarContentBrowser: (id: string) =>
      id === "zalo" ? browser : null,
  }).rail;
  assertEquals(
    windowForApp([recent, owner, loaded], "zalo"),
    loaded,
    "where it is loaded",
  );
  assertEquals(
    windowForApp([recent, owner, loaded], "mail"),
    owner,
    "else the preload owner",
  );
  assertEquals(windowForApp([recent], "mail"), recent, "else most recent");
}

function testNeverTheClaudeWindow(): void {
  const root = document.documentElement!;
  assert(
    findRailWindows().includes(window as unknown as RailWindow),
    "this window has an app bar",
  );
  root.setAttribute(CLAUDE_WINDOW_ATTR, "true");
  try {
    assert(
      !findRailWindows().includes(window as unknown as RailWindow),
      "a Claude window is never driven",
    );
  } finally {
    root.removeAttribute(CLAUDE_WINDOW_ATTR);
  }
}

function testToJsonSafe(): void {
  assertEquals(toJsonSafe(undefined), null, "undefined");
  assertEquals(json(toJsonSafe({ a: [1, "b"] })), '{"a":[1,"b"]}', "data");
  assertEquals(toJsonSafe(10n), "10", "bigint");
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  assertEquals(toJsonSafe(cyclic), "[object Object]", "cycles as text");
  const err = toJsonSafe(new RangeError("too far")) as Record<string, unknown>;
  assertEquals(err.name, "RangeError", "error name");
  assertEquals(err.message, "too far", "error message");
  const div = document.createElementNS("http://www.w3.org/1999/xhtml", "div");
  div.textContent = "x".repeat(5000);
  const node = toJsonSafe(div) as { nodeName: string; outerHTML: string };
  assertEquals(node.nodeName.toLowerCase(), "div", "node name");
  assert(node.outerHTML.length <= 2001, "outerHTML truncated");
  assertEquals(
    describeError({ name: "TypeError", message: "m", stack: "s" }),
    "TypeError: m\ns",
    "error-like from another compartment",
  );
  assertEquals(wrapAsync("return 1"), "(async () => {\nreturn 1\n})()", "wrap");
}

function testCapResult(): void {
  assertEquals(json(capResult({ a: 1 })), '{"result":{"a":1}}', "small");
  const big = capResult("y".repeat(MAX_EVAL_RESULT_CHARS + 10));
  assertEquals(big.truncated, true, "flagged");
  assertEquals(
    (big.result as string).length,
    MAX_EVAL_RESULT_CHARS,
    "capped",
  );
}

// -- Fake app bars ------------------------------------------------------------

async function testErrorsAndValidation(): Promise<void> {
  const none = makeRouter({ railWindows: () => [] });
  assertEquals((await call(none, "GET", "/trome/apps")).status, 503, "no bar");

  const { rail, calls } = fakeRail([entry("zalo")]);
  const router = makeRouter({ railWindows: () => [rail] });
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
  const two = makeRouter({ railWindows: () => [rail, fakeRail([]).rail] });
  assertEquals(
    (await call(two, "POST", "/trome/sleep-all", { includeChats: true }))
      .body.count,
    10,
    "includeChats, summed over windows",
  );
  assertEquals(
    (await call(router, "POST", "/trome/sleep-all")).body.count,
    2,
    "default sleep-all",
  );
}

async function testAttachFailsFast(): Promise<void> {
  const { rail, calls } = fakeRail([entry("zalo")]);
  const router = makeRouter({
    railWindows: () => [rail],
    tabManager: () => ({ attachToBrowser: () => "never" }),
    attachLoadTimeoutMs: 20_000,
  });
  const started = Date.now();
  const reply = await call(router, "POST", "/trome/apps/zalo/attach");
  assertEquals(reply.status, 409, "a load that cannot start is a 409");
  assert(Date.now() - started < 2000, "without waiting for the timeout");
  assertEquals(calls.join(), "load:zalo", "asked to load");
  const noA1 = makeRouter({
    railWindows: () => [rail],
    tabManager: () => ({}),
  });
  assertEquals(
    (await call(noA1, "POST", "/trome/apps/zalo/attach")).status,
    501,
    "a build without attachToBrowser says so",
  );
}

async function testAttachPoppedOut(): Promise<void> {
  const floating = { id: "floating" } as unknown as XULBrowserElement;
  const { rail } = fakeRail(
    [entry("zalo", { poppedOut: true, loaded: true })],
    {
      floorpPanelSidebarContentBrowser: () => floating,
    },
  );
  const attached: unknown[] = [];
  const router = makeRouter({
    railWindows: () => [rail],
    tabManager: () => ({
      attachToBrowser: (browser: XULBrowserElement) => {
        attached.push(browser);
        return "pop-1";
      },
    }),
  });
  const reply = await call(router, "POST", "/trome/apps/zalo/attach");
  assertEquals(reply.status, 200, "attached");
  assertEquals(attached[0], floating, "to the floating window's page");
  assert(!heldInstances().has("pop-1"), "nothing to hold in the sidebar");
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
  assertEquals(chrome.body.result, "object:object", "browser window global");
  const promised = await call(router, "POST", "/trome/chrome-eval", {
    code: "(async () => { await null; return { n: 7 }; })()",
  });
  assertEquals(json(promised.body.result), '{"n":7}', "promises are awaited");
  const awaited = await call(router, "POST", "/trome/chrome-eval", {
    code: "const v = await Promise.resolve(41);\nreturn v + 1;",
    async: true,
  });
  assertEquals(awaited.body.result, 42, "async: top-level await and return");
  const thrown = await call(router, "POST", "/trome/chrome-eval", {
    code: "throw new TypeError('boom')",
  });
  assertEquals(thrown.status, 500, "a throw is a 500");
  assert(
    String(thrown.body.error).includes("TypeError: boom"),
    "with name and message across compartments",
  );
  const node = await call(router, "POST", "/trome/chrome-eval", {
    code: "document.documentElement",
  });
  assertEquals(
    typeof (node.body.result as { nodeName?: string }).nodeName,
    "string",
    "a DOM node comes back as a summary",
  );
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
/** Firefox's first default container ("Personal"). */
const CONTAINER_ID = 1;

async function waitFor(check: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

const DATA_PREF = "floorp.panelSidebar.data";
const CONFIG_PREF = "floorp.panelSidebar.config";

type TitledBrowser = XULBrowserElement & {
  contentTitle?: string;
  docShellIsActive?: boolean;
};

/**
 * Adds a container web panel on a local page through the app bar's own
 * prefs, with auto-unload on (this test is bundled apart from the sidebar's
 * modules, so it drives the window only through its prefs and its published
 * API), then restores both prefs.
 */
async function withTestPanel(
  body: (
    router: Router,
    rail: RailWindow,
    attached: XULBrowserElement[],
  ) => Promise<void>,
): Promise<void> {
  const rail = findRailWindow();
  assert(rail, "the test window publishes the app bar");
  const savedData = Services.prefs.getStringPref(DATA_PREF, "");
  const savedConfig = Services.prefs.getStringPref(CONFIG_PREF, "");
  const attached: XULBrowserElement[] = [];
  const router = makeRouter({
    railWindows: () => [rail],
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
      JSON.stringify({ ...config, autoUnload: true }),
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
          userContextId: CONTAINER_ID,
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
    rail.floorpPanelSidebarHold?.(PANEL_ID, false);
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

const hostOf = (): Element | null =>
  document.getElementById(`sidebar-panel-${PANEL_ID}`);

async function testLiveAppBar(): Promise<void> {
  await withTestPanel(async (router, rail, attached) => {
    const listed = await appOf(router);
    assert(listed, "the new panel is listed");
    assertEquals(listed.sleeping, true, "not loaded yet");
    assertEquals(listed.url, PAGE, "its url");

    // Attach loads it out of view, then hands over the page's own browser.
    const reply = await call(router, "POST", `/trome/apps/${PANEL_ID}/attach`);
    assertEquals(reply.status, 200, `attach: ${json(reply.body)}`);
    const instanceId = reply.body.instanceId as string;
    assertEquals(instanceId, "test-instance-1", "instance id");
    const browser = attached[0] as TitledBrowser;
    const published = (hostOf() as unknown as {
      contentWindow: { floorpWebPanelContentBrowser?: XULBrowserElement };
    }).contentWindow.floorpWebPanelContentBrowser;
    assertEquals(browser, published, "the browser the panel published");
    assertEquals(
      browser.getAttribute("usercontextid"),
      String(CONTAINER_ID),
      "in the app's container (not the placeholder tab)",
    );
    await waitFor(
      () => browser.contentTitle === "Trome test app",
      "the local page loaded in the attached browser",
    );
    const app = await appOf(router);
    assertEquals(app?.selected, false, "still out of view");
    assertEquals(app?.held, true, "held for the instance");

    // Held: active out of view, and nothing puts it to sleep.
    await waitFor(
      () => browser.docShellIsActive === true,
      "a held page stays active out of view",
    );
    const slept = await call(router, "POST", "/trome/sleep-all", {
      includeChats: true,
    });
    assertEquals(slept.status, 200, "sleep-all");
    Services.obs.notifyObservers(
      null as unknown as nsISupports,
      "memory-pressure",
      "low-memory",
    );
    assert(hostOf(), "a held panel survives sleep-all and low memory");
    await call(router, "POST", `/trome/apps/${PANEL_ID}/open`);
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

    // The instance ends: the hold is released, sleep-all may unload it.
    Services.obs.notifyObservers(
      null as unknown as nsISupports,
      OS_INSTANCE_DESTROYED_TOPIC,
      instanceId,
    );
    assertEquals(
      rail.floorpPanelSidebarIsHeld?.(PANEL_ID),
      false,
      "released when the instance ends",
    );
    assert(!heldInstances().has(instanceId), "instance forgotten");

    // Sleep the shown app.
    const sleepReply = await call(
      router,
      "POST",
      `/trome/apps/${PANEL_ID}/sleep`,
    );
    assertEquals(sleepReply.body.ok, true, "sleep");
    await waitFor(() => !hostOf(), "its browser is gone");
    assertEquals((await appOf(router))?.selected, false, "closed");
  });
}

/** Closing a held, shown app with auto-unload on keeps it; sleep releases. */
async function testHeldSurvivesClose(): Promise<void> {
  await withTestPanel(async (router, rail) => {
    const reply = await call(router, "POST", `/trome/apps/${PANEL_ID}/attach`);
    assertEquals(reply.status, 200, "attach");
    await call(router, "POST", `/trome/apps/${PANEL_ID}/open`);
    assertEquals((await appOf(router))?.selected, true, "shown");
    // Opening it again toggles nothing; Alt+n style toggle closes it.
    const details = rail.floorpPanelSidebarAppDetails!();
    const n = details.findIndex((a) => a.id === PANEL_ID) + 1;
    (rail as unknown as { floorpPanelSidebarToggleNth: (n: number) => void })
      .floorpPanelSidebarToggleNth(n);
    await waitFor(
      () =>
        !rail.floorpPanelSidebarAppDetails!().find((a) => a.id === PANEL_ID)
          ?.selected,
      "closed",
    );
    assert(hostOf(), "closed with auto-unload on, still loaded while held");
    await call(router, "POST", `/trome/apps/${PANEL_ID}/sleep`);
    assertEquals(rail.floorpPanelSidebarIsHeld?.(PANEL_ID), false, "released");
    await waitFor(() => !hostOf(), "sleep unloads it");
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
    Services.obs.addObserver(observer, UNREAD_CHANGED_TOPIC);
    try {
      await call(router, "POST", `/trome/apps/${PANEL_ID}/open`);
      await waitFor(
        () => !!rail.floorpPanelSidebarContentBrowser?.(PANEL_ID),
        "panel loaded",
      );
      const browser = rail.floorpPanelSidebarContentBrowser!(
        PANEL_ID,
      )! as TitledBrowser;
      await waitFor(
        () => browser.contentTitle === "Trome test app",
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
      const mine = () => seen.filter((d) => JSON.parse(d).id === PANEL_ID);
      await waitFor(() => mine().length > 0, "trome-unread-changed fired");
      assertEquals(
        mine()[0],
        json({ id: PANEL_ID, unreadCount: 3, unreadDot: false }),
        "JSON data of the change",
      );
      assertEquals((await appOf(router))?.unreadCount, 3, "apps list count");
      await new Promise((resolve) => setTimeout(resolve, 300));
      assertEquals(mine().length, 1, "once, not once per window or read");
      // Going to sleep is not a change.
      await call(router, "POST", `/trome/apps/${PANEL_ID}/sleep`);
      await waitFor(() => !hostOf(), "asleep");
      await new Promise((resolve) => setTimeout(resolve, 300));
      assertEquals(mine().length, 1, "no notification for going to sleep");
    } finally {
      Services.obs.removeObserver(observer, UNREAD_CHANGED_TOPIC);
    }
  });
}

const tests: TestCase[] = [
  { name: "toTromeApp shape", fn: testToTromeApp },
  { name: "mergeApps over windows", fn: testMergeApps },
  { name: "windowForApp", fn: testWindowForApp },
  { name: "never the Claude window", fn: testNeverTheClaudeWindow },
  { name: "toJsonSafe / describeError", fn: testToJsonSafe },
  { name: "capResult", fn: testCapResult },
  { name: "errors and validation", fn: testErrorsAndValidation },
  { name: "attach fails fast", fn: testAttachFailsFast },
  { name: "attach a popped-out app", fn: testAttachPoppedOut },
  { name: "chrome-eval", fn: testChromeEvalGate },
  { name: "status", fn: testStatus },
  { name: "evalInChrome without window", fn: testEvalInChromeDirect },
  { name: "live: container app, attach, hold, release", fn: testLiveAppBar },
  { name: "live: held app survives close", fn: testHeldSurvivesClose },
  { name: "live: unread notification", fn: testUnreadNotification },
];

export async function runAllTests(): Promise<void> {
  await runTests("tromeRoutes.test.mts", tests);
}
