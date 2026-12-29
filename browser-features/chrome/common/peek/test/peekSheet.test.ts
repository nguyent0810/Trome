// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { closePeek, isPeekOpen, openPeek } from "../api.ts";
import { PEEK_ENABLED_PREF } from "../policy.ts";
import { PEEK_HOST_ATTR, PEEK_ROOT_ID } from "../view.ts";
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
  await wait(200);
  assertEquals(document.querySelectorAll(".trome-peek").length, 0, "sheet removed");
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

function testEscapeCloses(): void {
  closePeek();
  openPeek(URL_A);
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  window.dispatchEvent(event);
  assertEquals(isPeekOpen(), false, "Esc closed the sheet");
  assert(event.defaultPrevented, "Esc consumed");
  const after = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  window.dispatchEvent(after);
  assertEquals(after.defaultPrevented, false, "Esc left alone when closed");
}

async function testOpenAsTabKeepsPage(): Promise<void> {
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
  await wait(300);
  const enter = new KeyboardEvent("keydown", {
    key: "Enter",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  window.dispatchEvent(enter);
  assertEquals(isPeekOpen(), false, "sheet closed");
  assertEquals(gBrowser.tabs.length, before + 1, "one new tab");
  const tab = gBrowser.selectedTab;
  assert(tab !== original, "new tab selected");
  await wait(300);
  gBrowser.removeTab(tab);
  assertEquals(gBrowser.tabs.length, before, "new tab closes normally");
  gBrowser.selectedTab = original;
  await wait(200);
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "open, replace and close destroy the browser", fn: testOpenReplaceClose },
    { name: "container and private context", fn: testContainerAndPrivacy },
    { name: "refuses non-web URLs and pref off", fn: testRefusals },
    { name: "Esc closes only while open", fn: testEscapeCloses },
    { name: "Ctrl+Enter moves the page to a tab", fn: testOpenAsTabKeepsPage },
  ];
  try {
    await runTests("peekSheet.test.ts", tests);
  } finally {
    closePeek();
  }
}
