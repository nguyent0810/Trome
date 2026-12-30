// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  acceptPeekRequest,
  isWebUrl,
  type PeekClickFacts,
  shouldPeekClick,
} from "./NRPeekLinkPolicy.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../chrome/test/utils/test_harness.ts";

const ALT_CLICK: PeekClickFacts = {
  enabled: true,
  isTrusted: true,
  defaultPrevented: false,
  button: 0,
  altKey: true,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  href: "https://example.com/a",
  hasDownload: false,
  sandboxBlocksPopups: false,
};

function testTakesOnlyPlainTrustedAltClicks(): void {
  assertEquals(shouldPeekClick(ALT_CLICK), true, "trusted Alt+click on https");
  assertEquals(shouldPeekClick({ ...ALT_CLICK, isTrusted: false }), false, "untrusted");
  assertEquals(shouldPeekClick({ ...ALT_CLICK, altKey: false }), false, "plain click");
  assertEquals(shouldPeekClick({ ...ALT_CLICK, ctrlKey: true }), false, "Ctrl+Alt");
  assertEquals(shouldPeekClick({ ...ALT_CLICK, shiftKey: true }), false, "Shift+Alt");
  assertEquals(shouldPeekClick({ ...ALT_CLICK, metaKey: true }), false, "Meta+Alt");
  assertEquals(shouldPeekClick({ ...ALT_CLICK, button: 1 }), false, "middle button");
  assertEquals(shouldPeekClick({ ...ALT_CLICK, enabled: false }), false, "pref off");
}

function testPageCanRefuse(): void {
  assertEquals(
    shouldPeekClick({ ...ALT_CLICK, defaultPrevented: true }),
    false,
    "page handled the click",
  );
  assertEquals(shouldPeekClick({ ...ALT_CLICK, hasDownload: true }), false, "download link");
  assertEquals(
    shouldPeekClick({ ...ALT_CLICK, sandboxBlocksPopups: true }),
    false,
    "sandboxed frame without allow-popups",
  );
}

function testRefusedSchemes(): void {
  for (
    const href of [
      null,
      "file:///C:/Windows/win.ini",
      "chrome://browser/content/browser.xhtml",
      "javascript:alert(1)",
      "about:config",
      "data:text/html,x",
      "view-source:https://example.com",
    ]
  ) {
    assertEquals(shouldPeekClick({ ...ALT_CLICK, href }), false, `refuses ${href}`);
  }
  assertEquals(isWebUrl("http://127.0.0.1:8765/"), true, "http ok");
}

function testParentAcceptsOnlyActiveSenders(): void {
  const ok = { href: "https://example.com/", fromActiveBrowser: true, hasUserActivation: true };
  assertEquals(acceptPeekRequest(ok), "https://example.com/", "accepted");
  assertEquals(acceptPeekRequest({ ...ok, fromActiveBrowser: false }), null, "background tab refused");
  assertEquals(acceptPeekRequest({ ...ok, hasUserActivation: false }), null, "no user gesture refused");
  assertEquals(acceptPeekRequest({ ...ok, href: 42 }), null, "non-string refused");
  assertEquals(acceptPeekRequest({ ...ok, href: "file:///C:/" }), null, "file refused");
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "only plain trusted Alt+left clicks", fn: testTakesOnlyPlainTrustedAltClicks },
    { name: "the page can refuse", fn: testPageCanRefuse },
    { name: "refused schemes", fn: testRefusedSchemes },
    { name: "parent accepts only active senders", fn: testParentAcceptsOnlyActiveSenders },
  ];
  await runTests("NRPeekLinkPolicy.test.ts", tests);
}
