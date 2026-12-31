// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assert,
  assertEquals,
  runTests,
} from "../../../../chrome/test/utils/test_harness.ts";
import {
  installIsTabOpenPatch,
  mayCountAsOpen,
  panelShowsPrePath,
} from "../panel-push-quota.ts";

type Record = { uri: { prePath: string } | null; isTabOpen(): boolean };

/** A PushRecord-shaped prototype, as Gecko 162 has it. */
function fakeProto(openTabs: string[]) {
  const proto = {
    isTabOpen(this: Record): boolean {
      return !!this.uri && openTabs.includes(this.uri.prePath);
    },
    getLastVisit(this: Record): Promise<number> {
      if (this.isTabOpen()) return Promise.resolve(Date.now());
      return Promise.resolve(-Infinity);
    },
  };
  const record = (prePath: string | null): Record =>
    Object.assign(Object.create(proto), {
      uri: prePath === null ? null : { prePath },
    });
  return { proto, record };
}

export async function runAllTests(): Promise<void> {
  await runTests("panelPushQuota.test.mts", [
    {
      name: "only pages known to be ordinary count",
      fn() {
        const ordinary = { originAttributes: { privateBrowsingId: 0 } };
        assert(mayCountAsOpen(ordinary), "ordinary");
        assert(mayCountAsOpen({ usePrivateBrowsing: false }), "flag only");
        assert(
          !mayCountAsOpen({ originAttributes: { privateBrowsingId: 1 } }),
          "private",
        );
        assert(
          !mayCountAsOpen({ ...ordinary, usePrivateBrowsing: true }),
          "private flag",
        );
        assert(!mayCountAsOpen({}), "unknown");
        assert(!mayCountAsOpen(null), "gone");
      },
    },
    {
      name: "prePaths match exactly, never by prefix",
      fn() {
        const live = ["https://web.telegram.org", "https://chat.zalo.me"];
        assert(panelShowsPrePath(live, "https://web.telegram.org"), "same");
        assert(
          !panelShowsPrePath(live, "https://web.telegram.org.evil.test"),
          "longer host",
        );
        assert(!panelShowsPrePath(live, "http://web.telegram.org"), "scheme");
        assert(!panelShowsPrePath(live, ""), "empty");
        assert(!panelShowsPrePath(live, null), "no uri");
        assert(!panelShowsPrePath([], "https://web.telegram.org"), "none");
      },
    },
    {
      name: "a live panel counts as an open tab for its origin",
      fn() {
        const { proto, record } = fakeProto(["https://example.com"]);
        let live = ["https://web.telegram.org"];
        assertEquals(installIsTabOpenPatch(proto, () => live), "installed");
        assert(record("https://web.telegram.org").isTabOpen(), "panel");
        assert(record("https://example.com").isTabOpen(), "real tab");
        assert(!record("https://chat.zalo.me").isTabOpen(), "other origin");
        assert(!record(null).isTabOpen(), "record without uri");
        live = [];
        assert(
          !record("https://web.telegram.org").isTabOpen(),
          "an unloaded panel no longer counts",
        );
      },
    },
    {
      name: "the original is asked first",
      fn() {
        const { proto, record } = fakeProto(["https://example.com"]);
        let asked = 0;
        installIsTabOpenPatch(proto, () => {
          asked++;
          return [];
        });
        assert(record("https://example.com").isTabOpen(), "tab open");
        assertEquals(asked, 0, "panels not scanned when a tab is open");
      },
    },
    {
      name: "installing twice wraps once",
      fn() {
        const { proto, record } = fakeProto([]);
        let asked = 0;
        const live = () => {
          asked++;
          return ["https://web.telegram.org"];
        };
        assertEquals(installIsTabOpenPatch(proto, live), "installed");
        const once = proto.isTabOpen;
        assertEquals(installIsTabOpenPatch(proto, live), "already");
        assertEquals(proto.isTabOpen, once, "same function");
        record("https://web.telegram.org").isTabOpen();
        assertEquals(asked, 1, "one scan per call");
      },
    },
    {
      name: "a failing panel scan falls back to the original answer",
      fn() {
        const { proto, record } = fakeProto([]);
        installIsTabOpenPatch(proto, () => {
          throw new Error("registry gone");
        });
        assertEquals(record("https://web.telegram.org").isTabOpen(), false);
      },
    },
    {
      name: "a different shape is left alone",
      fn() {
        const noFn = { isTabOpen: true, getLastVisit() {} };
        assertEquals(installIsTabOpenPatch(noFn, () => []), "skipped");
        assertEquals(noFn.isTabOpen, true, "untouched");

        const withArgs = {
          isTabOpen(_window: unknown) {
            return false;
          },
          getLastVisit() {
            return this.isTabOpen(null);
          },
        };
        const before = withArgs.isTabOpen;
        assertEquals(installIsTabOpenPatch(withArgs, () => []), "skipped");
        assertEquals(withArgs.isTabOpen, before, "arity changed: untouched");

        const unused = {
          isTabOpen() {
            return false;
          },
          getLastVisit() {
            return 0;
          },
        };
        const kept = unused.isTabOpen;
        assertEquals(
          installIsTabOpenPatch(unused, () => []),
          "skipped",
          "getLastVisit no longer asks isTabOpen",
        );
        assertEquals(unused.isTabOpen, kept, "untouched");
      },
    },
    {
      name: "Gecko modules without source still get the patch",
      fn() {
        // Gecko discards the source of its own modules: toString() of
        // PushRecord.prototype.getLastVisit has no body to read.
        const getLastVisit = () => 0;
        Object.defineProperty(getLastVisit, "toString", {
          value: () => "getLastVisit() {\n    [native code]\n}",
        });
        const proto = {
          isTabOpen() {
            return false;
          },
          getLastVisit,
        };
        assertEquals(installIsTabOpenPatch(proto, () => []), "installed");
      },
    },
  ]);
}
