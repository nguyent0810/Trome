// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  bitsFromTypes,
  bookmarkFolderName,
  checkImportRequest,
  cleanLabel,
  type ImportProfile,
  isCardState,
  isSupportedBrowser,
  profileOutcome,
  typesFromBits,
} from "../NRStartPageImport.ts";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";

const listed: ImportProfile[] = [
  {
    source: "chrome",
    profileId: "Default",
    browser: "Chrome",
    profile: "Cá nhân",
    types: ["bookmarks", "passwords", "history"],
    running: false,
  },
  {
    source: "chromium-edge",
    profileId: "Profile 1",
    browser: "Edge",
    profile: "Công việc",
    types: ["bookmarks"],
    running: true,
  },
];

/** Deep equality through JSON (the harness compares with ===). */
function same(actual: unknown, expected: unknown, message: string): void {
  assertEquals(JSON.stringify(actual), JSON.stringify(expected), message);
}

function check(raw: unknown) {
  return checkImportRequest(raw, listed);
}

const tests: TestCase[] = [
  {
    name: "only Chromium-family migrators are supported",
    fn: () => {
      assert(isSupportedBrowser("chrome"), "chrome");
      assert(isSupportedBrowser("chromium-edge"), "edge");
      assert(!isSupportedBrowser("firefox"), "firefox");
      assert(!isSupportedBrowser("safari"), "safari");
      assert(!isSupportedBrowser("__proto__"), "prototype key");
      assert(!isSupportedBrowser(7), "not a string");
    },
  },
  {
    name: "bits and types round-trip in sheet order",
    fn: () => {
      const bits = bitsFromTypes(["history", "bookmarks"]);
      assertEquals(bits, 0x0024, "bits");
      same(
        typesFromBits(0x0020 | 0x0010 | 0x0004 | 0x0002),
        ["bookmarks", "passwords", "history"],
        "cookies bit ignored, order kept",
      );
    },
  },
  {
    name: "card states",
    fn: () => {
      assert(isCardState(""), "new");
      assert(isCardState("done"), "done");
      assert(isCardState("dismissed"), "dismissed");
      assert(!isCardState("open"), "unknown");
      assert(!isCardState(null), "null");
    },
  },
  {
    name: "a valid request keeps only offered types",
    fn: () => {
      const result = check({
        source: "chrome",
        profileId: "Default",
        types: ["passwords", "bookmarks", "formdata", "bookmarks"],
        otherFolderLabel: "Dấu trang khác",
      });
      assert(result.ok, "accepted");
      if (!result.ok) return;
      same(result.request.types, ["bookmarks", "passwords"], "types");
      assertEquals(result.request.otherFolderLabel, "Dấu trang khác", "label");
    },
  },
  {
    name: "unknown browser, profile or type is refused",
    fn: () => {
      same(
        check({ source: "firefox", profileId: "Default", types: ["history"] }),
        { ok: false, reason: "unknown-source" },
        "firefox",
      );
      same(
        check({ source: "chrome", profileId: "Profile 9", types: ["history"] }),
        { ok: false, reason: "unknown-profile" },
        "profile not listed",
      );
      same(
        check({ source: "chrome", profileId: "Profile 1", types: ["history"] }),
        { ok: false, reason: "unknown-profile" },
        "profile of another browser",
      );
      same(
        check({ source: "chrome", profileId: "Default", types: ["cookies"] }),
        { ok: false, reason: "unknown-type" },
        "cookies",
      );
      same(
        check({ source: "chrome", profileId: "Default", types: "history" }),
        { ok: false, reason: "no-types" },
        "types not an array",
      );
      same(
        check({
          source: "chromium-edge",
          profileId: "Profile 1",
          types: ["passwords"],
        }),
        { ok: false, reason: "no-types" },
        "nothing the profile offers",
      );
      same(check(null), { ok: false, reason: "malformed" }, "null");
    },
  },
  {
    name: "folder label falls back and is cleaned",
    fn: () => {
      const result = check({
        source: "chrome",
        profileId: "Default",
        types: ["bookmarks"],
        otherFolderLabel: "\u0000\n  ",
      });
      assert(result.ok, "accepted");
      if (result.ok) {
        assertEquals(result.request.otherFolderLabel, "Other bookmarks", "fb");
      }
      assertEquals(cleanLabel("a\tb\n c", 10), "a b c", "whitespace");
      assertEquals(cleanLabel("x".repeat(90), 60).length, 60, "cut");
      assertEquals(cleanLabel(42, 10), "", "not text");
    },
  },
  {
    name: "bookmark folders are named after browser and profile",
    fn: () => {
      assertEquals(
        bookmarkFolderName("Chrome", "Công việc"),
        "Chrome — Công việc",
        "pair",
      );
      assertEquals(bookmarkFolderName("Edge", ""), "Edge", "no profile");
      assertEquals(bookmarkFolderName("Brave", "Brave"), "Brave", "same");
      assert(
        [...bookmarkFolderName("Chrome", "p".repeat(200))].length <= 80,
        "length capped",
      );
    },
  },
  {
    name: "profile outcome",
    fn: () => {
      const ok = { type: "bookmarks" as const, ok: true, count: 3 };
      const bad = { type: "passwords" as const, ok: false, count: null };
      assertEquals(profileOutcome([ok], false), "ok", "all ok");
      assertEquals(profileOutcome([ok], true), "ok", "ok while open");
      assertEquals(profileOutcome([ok, bad], false), "partial", "partial");
      assertEquals(profileOutcome([bad], false), "failed", "failed");
      assertEquals(
        profileOutcome([ok, bad], true),
        "close-browser",
        "failure while open",
      );
      assertEquals(profileOutcome([], false), "failed", "nothing ran");
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("NRStartPageImport.test.ts", tests);
}
