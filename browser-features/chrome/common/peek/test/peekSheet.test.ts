// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { closePeek, isPeekOpen, openPeek } from "../api.ts";
import { PEEK_ENABLED_PREF } from "../policy.ts";
import { PEEK_HOST_ATTR, PEEK_ROOT_ID, principalForTab } from "../view.ts";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

// Refused at once by the OS; no network traffic leaves the machine.
const URL_A = "http://127.0.0.1:9/peek-a";
const URL_B = "http://127.0.0.1:9/peek-b";

type FrameBrowser = XULBrowserElement & {
  frameLoader: object | null;
  browsingContext: { isDiscarded: boolean; usePrivateBrowsing: boolean } | null;
};

function sheets(): Element[] {
  return [...document.querySelectorAll(".trome-peek:not(.trome-peek-closing)")];
}

function peekBrowsers(): FrameBrowser[] {
  return [...document.querySelectorAll(".trome-peek-browser")] as FrameBrowser[];
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function testOpenReplaceClose(): Promise<void> {
  closePeek();
  assertEquals(openPeek(URL_A, { userContextId: 0 }), true, "opens");
  assert(isPeekOpen(), "open");
  assertEquals(sheets().length, 1, "one sheet");
  assert(document.getElementById(PEEK_ROOT_ID), "sheet has id");
  assert(
    document.getElementById("tabbrowser-tabbox")?.hasAttribute(PEEK_HOST_ATTR),
    "tabbox marked",
  );
  const first = peekBrowsers()[0];
  assert(first, "a content browser");
  assertEquals(first.getAttribute("remote"), "true", "remote browser");

  assertEquals(openPeek(URL_B), true, "second open");
  assertEquals(sheets().length, 1, "still one sheet");
  assertEquals(peekBrowsers().length, 1, "still one browser");
  assertEquals(peekBrowsers()[0], first, "same browser reused for replace");

  const context = first.browsingContext;
  closePeek();
  assertEquals(isPeekOpen(), false, "closed");
  await waitFor(
    () => document.querySelectorAll(".trome-peek").length === 0,
    "sheet removed after the close animation",
  );
  assertEquals(first.isConnected, false, "browser removed");
  assertEquals(first.frameLoader, null, "frame loader destroyed");
  assert(!context || context.isDiscarded, "browsing context discarded");
  assert(
    !document.getElementById("tabbrowser-tabbox")?.hasAttribute(PEEK_HOST_ATTR),
    "tabbox unmarked",
  );
}

function testContainerAndPrivacy(): void {
  closePeek();
  openPeek(URL_A, { userContextId: 2 });
  const b = peekBrowsers()[0];
  assertEquals(b.getAttribute("usercontextid"), "2", "container kept");
  const windowPrivate = (window as Window & {
    PrivateBrowsingUtils?: { isWindowPrivate(w: Window): boolean };
  }).PrivateBrowsingUtils?.isWindowPrivate(window) ?? false;
  assertEquals(
    b.browsingContext?.usePrivateBrowsing ?? false,
    windowPrivate,
    "privacy follows the window",
  );
  openPeek(URL_B, { userContextId: 0 });
  assertEquals(peekBrowsers().filter((x) => x.isConnected && !x.closest(".trome-peek-closing")).length, 1, "one live browser after container change");
  assertEquals(peekBrowsers()[0].getAttribute("usercontextid"), "0", "new container");
  closePeek();
}

function testRefusals(): void {
  closePeek();
  assertEquals(openPeek("chrome://browser/content/browser.xhtml"), false, "chrome refused");
  assertEquals(openPeek("file:///C:/"), false, "file refused");
  Services.prefs.setBoolPref(PEEK_ENABLED_PREF, false);
  try {
    assertEquals(openPeek(URL_A), false, "off: refused");
    assertEquals(isPeekOpen(), false, "off: nothing open");
  } finally {
    Services.prefs.clearUserPref(PEEK_ENABLED_PREF);
  }
}

function key(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
}

async function waitFor(check: () => boolean, what: string, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`timed out: ${what}`);
    await wait(25);
  }
}

function peekButton(cls: string): HTMLElement {
  const el = document.querySelector(`#${PEEK_ROOT_ID} .${cls}`) as HTMLElement | null;
  assert(el, `${cls} exists`);
  return el;
}

function testKeysOnlyWithFocusInPeek(): void {
  closePeek();
  openPeek(URL_A);
  // Focus in the main window (urlbar): Esc and Ctrl+Enter are not Peek's.
  const urlbar = document.getElementById("urlbar-input") ?? document.documentElement;
  const outsideEsc = key({ key: "Escape" });
  urlbar.dispatchEvent(outsideEsc);
  assertEquals(isPeekOpen(), true, "Esc in the urlbar leaves Peek open");
  assertEquals(outsideEsc.defaultPrevented, false, "urlbar Esc untouched");
  const outsideEnter = key({ key: "Enter", ctrlKey: true });
  urlbar.dispatchEvent(outsideEnter);
  assertEquals(isPeekOpen(), true, "Ctrl+Enter in the urlbar is the urlbar's");
  assertEquals(outsideEnter.defaultPrevented, false, "urlbar Ctrl+Enter untouched");

  // Focus on Peek's own bar: Esc closes.
  const inside = key({ key: "Escape" });
  peekButton("trome-peek-close").dispatchEvent(inside);
  assertEquals(isPeekOpen(), false, "Esc on the Peek bar closes");
  assert(inside.defaultPrevented, "Esc consumed");
  const after = key({ key: "Escape" });
  // deno-lint-ignore no-window-prefix -- the browser chrome Window, not the test sandbox.
  window.dispatchEvent(after);
  assertEquals(after.defaultPrevented, false, "Esc left alone when closed");
}

function testTabPrincipal(): void {
  const oa = { userContextId: 2, privateBrowsingId: 0 };
  const system = Services.scriptSecurityManager.getSystemPrincipal();
  const fromSystem = principalForTab(system, oa);
  assert(!fromSystem.isSystemPrincipal, "never the system principal");
  assert(fromSystem.isNullPrincipal, "null principal instead");
  assertEquals(fromSystem.originAttributes.userContextId, 2, "keeps the container");
  const web = Services.scriptSecurityManager.createContentPrincipal(
    Services.io.newURI("https://example.com/"),
    { userContextId: 2 },
  );
  assertEquals(principalForTab(web, oa), web, "the page's own principal");
  const about = Services.scriptSecurityManager.createContentPrincipal(
    Services.io.newURI("about:neterror"),
    {},
  );
  assert(principalForTab(about, oa).isNullPrincipal, "error page principal not reused");
}

async function testOpenAsTab(): Promise<void> {
  closePeek();
  const gBrowser = (window as Window & {
    gBrowser: {
      tabs: XULElement[];
      selectedTab: XULElement;
      removeTab(tab: XULElement): void;
    };
  }).gBrowser;
  const before = gBrowser.tabs.length;
  const original = gBrowser.selectedTab;
  openPeek(URL_A);
  const enter = key({ key: "Enter", ctrlKey: true });
  peekButton("trome-peek-open-tab").dispatchEvent(enter);
  assertEquals(isPeekOpen(), false, "sheet closed");
  assertEquals(gBrowser.tabs.length, before + 1, "one new tab");
  const tab = gBrowser.selectedTab;
  assert(tab !== original, "new tab selected");
  gBrowser.removeTab(tab);
  await waitFor(() => gBrowser.tabs.length === before, "new tab closes normally");
  gBrowser.selectedTab = original;
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "open, replace and close destroy the browser", fn: testOpenReplaceClose },
    { name: "container and private context", fn: testContainerAndPrivacy },
    { name: "refuses non-web URLs and pref off", fn: testRefusals },
    { name: "keys only with focus in Peek", fn: testKeysOnlyWithFocusInPeek },
    { name: "tab load never uses the system principal", fn: testTabPrincipal },
    { name: "Ctrl+Enter opens the page as a tab", fn: testOpenAsTab },
  ];
  try {
    await runTests("peekSheet.test.ts", tests);
  } finally {
    closePeek();
  }
}
