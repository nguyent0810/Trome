// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { createPeekController } from "../controller.ts";
import {
  isPeekableUrl,
  isRecentAltClick,
  peekKeyAction,
  peekKeyDecision,
  tabSourceFor,
} from "../policy.ts";
import type {
  PeekHost,
  PeekOpenOptions,
  PeekView,
  PeekViewActions,
} from "../types.ts";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

class FakeView implements PeekView {
  loads: string[] = [];
  destroyed = false;
  tabs = 0;
  splits = 0;
  constructor(readonly actions: PeekViewActions) {}
  load(url: string, _opts: PeekOpenOptions): void {
    this.loads.push(url);
  }
  openAsTab(): boolean {
    this.tabs++;
    return true;
  }
  splitWithCurrent(): boolean {
    this.splits++;
    return true;
  }
  destroy(): void {
    this.destroyed = true;
  }
}

class FakeHost implements PeekHost {
  enabled = true;
  views: FakeView[] = [];
  isEnabled(): boolean {
    return this.enabled;
  }
  createView(actions: PeekViewActions): PeekView {
    const view = new FakeView(actions);
    this.views.push(view);
    return view;
  }
}

function testOpenCreatesOneSheet(): void {
  const host = new FakeHost();
  const peek = createPeekController(host);
  assertEquals(peek.isPeekOpen(), false, "closed at start");
  assertEquals(peek.openPeek("https://a.example/"), true, "open succeeds");
  assertEquals(peek.isPeekOpen(), true, "open after openPeek");
  assertEquals(host.views.length, 1, "one view created");
  assertEquals(host.views[0].loads[0], "https://a.example/", "url loaded");
}

function testSecondOpenReplacesContent(): void {
  const host = new FakeHost();
  const peek = createPeekController(host);
  peek.openPeek("https://a.example/");
  peek.openPeek("https://b.example/");
  assertEquals(host.views.length, 1, "still one sheet");
  assertEquals(host.views[0].loads.join(" "), "https://a.example/ https://b.example/", "replaced");
}

function testCloseDestroysAndReopenMakesNewView(): void {
  const host = new FakeHost();
  const peek = createPeekController(host);
  peek.openPeek("https://a.example/");
  peek.closePeek();
  assertEquals(peek.isPeekOpen(), false, "closed");
  assertEquals(host.views[0].destroyed, true, "view destroyed on close");
  peek.closePeek();
  peek.openPeek("https://c.example/");
  assertEquals(host.views.length, 2, "a fresh view after close");
  assertEquals(host.views[1].destroyed, false, "new view alive");
}

function testDisabledPrefRefuses(): void {
  const host = new FakeHost();
  host.enabled = false;
  const peek = createPeekController(host);
  assertEquals(peek.openPeek("https://a.example/"), false, "refused when off");
  assertEquals(host.views.length, 0, "no view when off");
}

function testRejectsNonWebUrls(): void {
  const host = new FakeHost();
  const peek = createPeekController(host);
  for (
    const url of [
      "chrome://browser/content/browser.xhtml",
      "file:///C:/Windows/win.ini",
      "javascript:alert(1)",
      "about:config",
      "data:text/html,hi",
      "not a url",
    ]
  ) {
    assertEquals(peek.openPeek(url), false, `refuses ${url}`);
  }
  assertEquals(host.views.length, 0, "nothing opened");
}

function testOpenAsTabAndSplitCloseTheSheet(): void {
  const host = new FakeHost();
  const peek = createPeekController(host);
  peek.openPeek("https://a.example/");
  host.views[0].actions.openAsTab();
  assertEquals(host.views[0].tabs, 1, "moved to a tab");
  assertEquals(host.views[0].destroyed, true, "sheet removed after move");
  assertEquals(peek.isPeekOpen(), false, "closed after move");

  peek.openPeek("https://b.example/");
  host.views[1].actions.split();
  assertEquals(host.views[1].splits, 1, "split requested");
  assertEquals(peek.isPeekOpen(), false, "closed after split");
}

function testKeyHandlingOnlyWhileOpen(): void {
  const host = new FakeHost();
  const peek = createPeekController(host);
  const esc = {
    key: "Escape",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
  };
  assertEquals(peek.handleKey(esc), false, "Esc ignored while closed");
  peek.openPeek("https://a.example/");
  assertEquals(peek.handleKey(esc), true, "Esc consumed while open");
  assertEquals(peek.isPeekOpen(), false, "Esc closes");

  peek.openPeek("https://a.example/");
  const ctrlEnter = { ...esc, key: "Enter", ctrlKey: true };
  assertEquals(peek.handleKey(ctrlEnter), true, "Ctrl+Enter consumed");
  assertEquals(host.views[1].tabs, 1, "Ctrl+Enter opens as tab");
}

function testPolicy(): void {
  assert(isPeekableUrl("https://zalo.me/x"), "https ok");
  assert(isPeekableUrl("http://example.com"), "http ok");
  assert(!isPeekableUrl("HTTPS:"), "scheme-only refused");
  assert(!isPeekableUrl("view-source:https://a.example"), "view-source refused");
  const base = {
    key: "Escape",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
  };
  assertEquals(peekKeyAction(base), "close", "Esc");
  assertEquals(peekKeyAction({ ...base, shiftKey: true }), null, "Shift+Esc not ours");
  assertEquals(peekKeyAction({ ...base, key: "Enter", ctrlKey: true }), "open-tab", "Ctrl+Enter");
  assertEquals(peekKeyAction({ ...base, key: "Enter" }), null, "plain Enter belongs to the page");
  assertEquals(
    peekKeyAction({ ...base, key: "Enter", ctrlKey: true, shiftKey: true }),
    null,
    "Ctrl+Shift+Enter not ours",
  );
}

function testTabSource(): void {
  assertEquals(
    tabSourceFor("https://a.example/x", "https://a.example/")?.from,
    "page",
    "current page wins",
  );
  assertEquals(
    tabSourceFor("https://a.example/x", "https://a.example/")?.url,
    "https://a.example/x",
    "current URL",
  );
  assertEquals(
    tabSourceFor("about:blank", "https://a.example/")?.from,
    "requested",
    "still loading: the requested URL",
  );
  assertEquals(tabSourceFor("", "https://a.example/")?.url, "https://a.example/", "no page yet");
  assertEquals(
    tabSourceFor("about:neterror?e=x", "https://a.example/"),
    null,
    "left http(s): no tab, no silent fallback",
  );
  assertEquals(tabSourceFor("data:text/html,x", "https://a.example/"), null, "data: refused");
  assertEquals(tabSourceFor("about:blank", ""), null, "nothing requested");
}

function testKeyDecision(): void {
  const esc = { key: "Escape", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  const base = { inPeek: true, defaultPrevented: false, remoteTarget: false, isReply: false };
  assertEquals(peekKeyDecision({ ...base, inPeek: false }, esc), "ignore", "focus outside Peek");
  assertEquals(
    peekKeyDecision({ ...base, inPeek: false }, { ...esc, key: "Enter", ctrlKey: true }),
    "ignore",
    "Ctrl+Enter in the urlbar stays the urlbar's",
  );
  assertEquals(peekKeyDecision(base, esc), "handle", "Esc on the Peek bar");
  assertEquals(peekKeyDecision({ ...base, defaultPrevented: true }, esc), "ignore", "already handled");
  assertEquals(
    peekKeyDecision({ ...base, remoteTarget: true }, esc),
    "wait",
    "page in Peek sees the key first",
  );
  assertEquals(
    peekKeyDecision({ ...base, remoteTarget: true, isReply: true }, esc),
    "handle",
    "page left it alone",
  );
  assertEquals(
    peekKeyDecision({ ...base, remoteTarget: true, isReply: true, defaultPrevented: true }, esc),
    "ignore",
    "page used Esc (e.g. its own dialog)",
  );
  assertEquals(peekKeyDecision(base, { ...esc, key: "a" }), "ignore", "other keys");
}

function testRecentAltClick(): void {
  assertEquals(isRecentAltClick(null, 1000), false, "no Alt+click seen");
  assertEquals(isRecentAltClick(900, 1000), true, "100 ms ago");
  assertEquals(isRecentAltClick(1000, 1000), true, "same instant");
  assertEquals(isRecentAltClick(0, 2000), false, "2 s ago is too old");
  assertEquals(isRecentAltClick(1500, 1000), false, "clock went backwards");
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "open creates a single sheet", fn: testOpenCreatesOneSheet },
    { name: "second open replaces content", fn: testSecondOpenReplacesContent },
    { name: "close destroys; reopen is a fresh view", fn: testCloseDestroysAndReopenMakesNewView },
    { name: "pref off refuses", fn: testDisabledPrefRefuses },
    { name: "non-web URLs refused", fn: testRejectsNonWebUrls },
    { name: "open as tab and split close the sheet", fn: testOpenAsTabAndSplitCloseTheSheet },
    { name: "Esc / Ctrl+Enter only while open", fn: testKeyHandlingOnlyWhileOpen },
    { name: "url and key policy", fn: testPolicy },
    { name: "which URL a tab gets", fn: testTabSource },
    { name: "key routing: focus and page first", fn: testKeyDecision },
    { name: "Alt+click gesture window", fn: testRecentAltClick },
  ];
  await runTests("peekController.test.ts", tests);
}
