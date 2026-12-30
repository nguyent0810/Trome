// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  interceptPanelNewTabs,
  OPEN_NEWTAB,
  OPEN_NEWWINDOW,
  peekableUrl,
  peekApiOf,
  routeWebPanelLinksToPeek,
} from "../utils/panel-link-peek.ts";
import type { BrowserDOMWindowLike } from "../utils/type.ts";
import {
  assert,
  assertEquals,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

const OPENED = { tab: true };

function fakeDOMWindow(calls: string[]): BrowserDOMWindowLike {
  return {
    createContentWindow: () => {
      calls.push("createContentWindow");
      return null;
    },
    openURI: () => {
      calls.push("openURI");
      return null;
    },
    createContentWindowInFrame: (uri) => {
      calls.push(`create:${uri?.spec}`);
      return OPENED;
    },
    openURIInFrame: (uri) => {
      calls.push(`open:${uri?.spec}`);
      return OPENED;
    },
    canClose: () => true,
    get tabCount() {
      return 4;
    },
  };
}

const params = {
  openerOriginAttributes: { userContextId: 7 },
  triggeringPrincipal: { fake: "principal" },
};

function uri(spec: string) {
  return { spec };
}

function testPeekableUrl(): void {
  assertEquals(
    peekableUrl("https://a.example/x"),
    "https://a.example/x",
    "https",
  );
  assertEquals(peekableUrl("http://a.example/"), "http://a.example/", "http");
  assertEquals(peekableUrl("about:blank"), null, "about:blank opens a tab");
  assertEquals(peekableUrl("javascript:1"), null, "scripts never");
  assertEquals(peekableUrl("mailto:a@b.c"), null, "mail links");
  assertEquals(peekableUrl(null), null, "no address");
}

function testFeatureDetection(): void {
  assertEquals(peekApiOf({}), null, "Peek not installed");
  assertEquals(
    peekApiOf({ gTromePeek: { openPeek: "nope" } }),
    null,
    "not a function",
  );
  const api = { openPeek: () => true };
  assertEquals(peekApiOf({ gTromePeek: api }), api, "installed");
}

function testPeekTakesNewTabLinks(): void {
  const calls: string[] = [];
  const peeked: string[] = [];
  const wrapped = interceptPanelNewTabs(fakeDOMWindow(calls), (url, info) => {
    peeked.push(`${url}@${info.userContextId}`);
    return true;
  });
  const result = wrapped.openURIInFrame(
    uri("https://shop.example/item"),
    params,
    OPEN_NEWTAB,
    0,
    "",
  );
  assertEquals(result, null, "no tab opens");
  assertEquals(peeked.join(), "https://shop.example/item@7", "Peek got it");
  assertEquals(calls.length, 0, "the original was not asked");
}

function testOpenerAndNamedWindowsAreKept(): void {
  // window.open() keeping its opener (sign-in with Google/Facebook, print or
  // download helpers) and named targets must get a real window.
  const calls: string[] = [];
  let asked = 0;
  const wrapped = interceptPanelNewTabs(fakeDOMWindow(calls), () => {
    asked++;
    return true;
  });
  assertEquals(
    wrapped.createContentWindowInFrame(
      uri("https://accounts.example/signin"),
      params,
      OPEN_NEWTAB,
      0,
      "",
    ),
    OPENED,
    "the opener path opens a tab with its opener",
  );
  assertEquals(
    wrapped.openURIInFrame(
      uri("https://a.example/"),
      params,
      OPEN_NEWTAB,
      0,
      "report",
    ),
    OPENED,
    "a named target is left to Firefox",
  );
  assertEquals(
    wrapped.openURIInFrame(
      uri("https://a.example/"),
      params,
      OPEN_NEWTAB,
      0,
      "_blank",
    ),
    null,
    "_blank is no name",
  );
  assertEquals(
    wrapped.createContentWindowInFrame(
      uri("https://c.example/"),
      { ...params, openWindowInfo: { forceNoOpener: true } },
      OPEN_NEWTAB,
      0,
      "",
    ),
    null,
    "a noopener link created through this path still goes to Peek",
  );
  assertEquals(asked, 2, "Peek asked only for the two plain links");
  assertEquals(
    calls.join(),
    "create:https://accounts.example/signin,open:https://a.example/",
    "the original opened both",
  );
}

function testFallsBackToTab(): void {
  const calls: string[] = [];
  const declined = interceptPanelNewTabs(fakeDOMWindow(calls), () => false);
  assertEquals(
    declined.openURIInFrame(
      uri("https://a.example/"),
      params,
      OPEN_NEWTAB,
      0,
      "",
    ),
    OPENED,
    "Peek off or missing: a tab as before",
  );
  const throwing = interceptPanelNewTabs(fakeDOMWindow(calls), () => {
    throw new Error("broken peek");
  });
  assertEquals(
    throwing.openURIInFrame(
      uri("https://b.example/"),
      params,
      OPEN_NEWTAB,
      0,
      "",
    ),
    OPENED,
    "a failing Peek never loses the link",
  );
  assertEquals(
    calls.join(),
    "open:https://a.example/,open:https://b.example/",
    "tabs",
  );
}

function testLeavesOtherOpensAlone(): void {
  const calls: string[] = [];
  let asked = 0;
  const wrapped = interceptPanelNewTabs(fakeDOMWindow(calls), () => {
    asked++;
    return true;
  });
  wrapped.openURIInFrame(
    uri("https://a.example/"),
    params,
    OPEN_NEWWINDOW,
    0,
    "",
  );
  wrapped.openURIInFrame(uri("https://a.example/"), params, 4, 0, "");
  wrapped.openURIInFrame(uri("about:blank"), params, OPEN_NEWTAB, 0, "");
  wrapped.createContentWindowInFrame(null, params, OPEN_NEWTAB, 0, "");
  assertEquals(asked, 0, "sign-in popups, background tabs, blank windows");
  assertEquals(calls.length, 4, "all go to the original");
  assertEquals(wrapped.tabCount, 4, "other members delegate");
  assertEquals(wrapped.canClose(), true, "canClose delegates");
}

function testMainWindowRouteOnlyTakesPanelLinks(): void {
  const calls: string[] = [];
  const panelBrowser = { panel: true };
  const tabBrowser = { panel: false };
  const peeked: string[] = [];
  const win = {
    browserDOMWindow: fakeDOMWindow(calls),
    gTromePeek: {
      openPeek: (url: string, opts?: { sourceLabel?: string }) => {
        peeked.push(`${url}@${opts?.sourceLabel}`);
        return true;
      },
    },
  };
  const restore = routeWebPanelLinksToPeek(
    win as unknown as Window,
    (opener) => (opener as { panel?: boolean } | null)?.panel ? "Zalo" : null,
  );
  const bdw = win.browserDOMWindow;
  assertEquals(
    bdw.openURIInFrame(
      uri("https://a.example/"),
      { ...params, openerBrowser: panelBrowser },
      OPEN_NEWTAB,
      0,
      "",
    ),
    null,
    "a link from a web panel goes to Peek",
  );
  assertEquals(
    bdw.openURIInFrame(
      uri("https://b.example/"),
      { ...params, openerBrowser: tabBrowser },
      OPEN_NEWTAB,
      0,
      "",
    ),
    OPENED,
    "a link from an ordinary tab opens a tab",
  );
  assertEquals(
    peeked.join(),
    "https://a.example/@Zalo",
    "labelled with the app",
  );
  restore();
  assert(win.browserDOMWindow !== bdw, "the original is put back");
}

export function runAllTests(): void {
  const tests: TestCase[] = [
    { name: "peekable url", fn: testPeekableUrl },
    { name: "feature detection", fn: testFeatureDetection },
    { name: "peek takes new-tab links", fn: testPeekTakesNewTabLinks },
    {
      name: "opener and named windows kept",
      fn: testOpenerAndNamedWindowsAreKept,
    },
    { name: "falls back to a tab", fn: testFallsBackToTab },
    { name: "leaves other opens alone", fn: testLeavesOtherOpensAlone },
    {
      name: "main window: panel links only",
      fn: testMainWindowRouteOnlyTakesPanelLinks,
    },
  ];
  const failures: string[] = [];
  for (const test of tests) {
    try {
      test.fn();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${test.name}: ${message}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`panelLinkPeek.test.ts failures: ${failures.join(" | ")}`);
  }
}
