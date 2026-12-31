// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  type GeckoHelpers,
  hasTypedFormData,
  readTabState,
  type SleepableTab,
} from "../tab-state.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

const NOW = 1_800_000_000_000;

/** A loaded background tab as Gecko shows it, with overrides. */
function fakeTab(
  overrides: Partial<SleepableTab> = {},
  attributes: Record<string, string> = {},
): SleepableTab {
  return {
    selected: false,
    pinned: false,
    soundPlaying: false,
    pictureinpicture: false,
    undiscardable: false,
    lastAccessed: NOW - 60_000,
    linkedPanel: "panel-1",
    linkedBrowser: {
      isConnected: true,
      docShellIsActive: false,
      currentURI: { spec: "https://example.com/" },
      browsingContext: {
        currentWindowGlobal: { hasActivePeerConnections: () => false },
      },
    },
    hasAttribute: (name: string) => name in attributes,
    getAttribute: (name: string) => attributes[name] ?? null,
    ...overrides,
  };
}

/** Session restore form data for one page, with nested frames. */
function testTypedFormData(): void {
  assertEquals(hasTypedFormData(null), false, "no form data");
  assertEquals(
    hasTypedFormData({ url: "https://a/", id: {}, xpath: {} }),
    false,
    "nothing typed",
  );
  assertEquals(
    hasTypedFormData({ url: "https://a/", id: { f: "draft" } }),
    true,
    "a field by id",
  );
  assertEquals(
    hasTypedFormData({ xpath: { "/html/body/input": "x" } }),
    true,
    "a field by xpath",
  );
  assertEquals(
    hasTypedFormData({ innerHTML: "<p>hi</p>" }),
    true,
    "a designMode document",
  );
  assertEquals(
    hasTypedFormData({
      url: "https://mail/",
      children: [null, { url: "about:blank", innerHTML: "<p>body</p>" }],
    }),
    true,
    "an editor in a frame",
  );
  assertEquals(
    hasTypedFormData({ children: [null, { id: {} }] }),
    false,
    "frames with nothing typed",
  );
}

/** Each Gecko flag lands in the matching state field. */
function testReadsGeckoFlags(): void {
  const helpers: GeckoHelpers = {};
  const plain = readTabState("k", fakeTab(), helpers, NOW, false);
  assertEquals(plain.key, "k", "key");
  assertEquals(plain.url, "https://example.com/", "url");
  assertEquals(plain.lastAccessed, NOW - 60_000, "last accessed");
  assertEquals(plain.discarded, false, "loaded");
  assertEquals(plain.loading, false, "not loading");

  assertEquals(
    readTabState("k", fakeTab({ linkedPanel: "" }), helpers, NOW, false)
      .discarded,
    true,
    "no panel means asleep",
  );
  assertEquals(
    readTabState("k", fakeTab({}, { pending: "true" }), helpers, NOW, false)
      .discarded,
    true,
    "pending tabs were never loaded",
  );
  assertEquals(
    readTabState("k", fakeTab({}, { busy: "true" }), helpers, NOW, false)
      .loading,
    true,
    "busy means loading",
  );
  assertEquals(
    readTabState("k", fakeTab({ splitview: {} }), helpers, NOW, false)
      .inSplitView,
    true,
    "a tab in a split view",
  );
  assertEquals(
    readTabState("k", fakeTab({ lastAccessed: Infinity }), helpers, NOW, false)
      .lastAccessed,
    NOW,
    "the selected tab reports Infinity",
  );
  assertEquals(
    readTabState(
      "k",
      fakeTab({ undiscardable: true }, {
        "floorp-auto-unload-excluded": "true",
      }),
      helpers,
      NOW,
      false,
    ).undiscardable,
    false,
    "our own always-awake mark is not another feature's",
  );
}

/** Anything that fails while reading a call counts as a call. */
function testWebRTCFailsClosed(): void {
  const throwing: GeckoHelpers = {
    webrtcUI: {
      browserHasStreams: () => {
        throw new Error("gone");
      },
    },
  };
  assertEquals(
    readTabState("k", fakeTab(), throwing, NOW, false).usingWebRTC,
    true,
    "an error keeps the tab awake",
  );
  const streaming: GeckoHelpers = {
    webrtcUI: { browserHasStreams: () => true },
  };
  assertEquals(
    readTabState("k", fakeTab(), streaming, NOW, false).usingWebRTC,
    true,
    "camera or microphone",
  );
  const peer = fakeTab();
  peer.linkedBrowser!.browsingContext = {
    currentWindowGlobal: { hasActivePeerConnections: () => true },
  };
  assertEquals(
    readTabState("k", peer, {}, NOW, false).usingWebRTC,
    true,
    "a peer connection",
  );
  assertEquals(
    readTabState("k", fakeTab(), {}, NOW, false).usingWebRTC,
    false,
    "no call",
  );
}

/** Typed input is read only when asked, and unreadable state counts. */
function testTypedInputIsReadOnRequest(): void {
  let reads = 0;
  const helpers: GeckoHelpers = {
    sessionStore: {
      getTabState: () => {
        reads++;
        return JSON.stringify({ formdata: { id: { f: "draft" } } });
      },
    },
  };
  assertEquals(
    readTabState("k", fakeTab(), helpers, NOW, false).hasUnsavedInput,
    false,
    "not read for the cheap snapshot",
  );
  assertEquals(reads, 0, "session state left alone");
  assertEquals(
    readTabState("k", fakeTab(), helpers, NOW, true).hasUnsavedInput,
    true,
    "read before a discard",
  );
  const broken: GeckoHelpers = {
    sessionStore: { getTabState: () => "{not json" },
  };
  assertEquals(
    readTabState("k", fakeTab(), broken, NOW, true).hasUnsavedInput,
    true,
    "unreadable state keeps the tab awake",
  );
}

/**
 * A site allowed to show notifications (Facebook, Zalo in a tab) is read off
 * the page's principal; an unreadable permission counts as no permission, so
 * one broken lookup cannot keep every tab awake.
 */
function testNotificationPermission(): void {
  const principal = { origin: "https://www.facebook.com" };
  const asked: unknown[] = [];
  const helpers: GeckoHelpers = {
    notifications: {
      allowed: (p) => {
        asked.push(p);
        return p === principal;
      },
    },
  };
  const fb = fakeTab();
  fb.linkedBrowser!.contentPrincipal = principal;
  assertEquals(
    readTabState("k", fb, helpers, NOW, false).notificationsAllowed,
    true,
    "a site allowed to notify",
  );
  assertEquals(asked[0], principal, "asked about the page's principal");
  assertEquals(
    readTabState("k", fakeTab(), helpers, NOW, false).notificationsAllowed,
    false,
    "a site without the permission",
  );
  assertEquals(
    readTabState("k", fakeTab(), {}, NOW, false).notificationsAllowed,
    false,
    "no permission manager",
  );
  const throwing: GeckoHelpers = {
    notifications: {
      allowed: () => {
        throw new Error("gone");
      },
    },
  };
  assertEquals(
    readTabState("k", fb, throwing, NOW, false).notificationsAllowed,
    false,
    "an error is no permission",
  );
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "notification permission", fn: testNotificationPermission },
    { name: "typed form data", fn: testTypedFormData },
    { name: "Gecko flags are read", fn: testReadsGeckoFlags },
    { name: "WebRTC fails closed", fn: testWebRTCFailsClosed },
    {
      name: "typed input is read on request",
      fn: testTypedInputIsReadOnRequest,
    },
  ];

  await runTests("tabState.test.ts", tests);
}
