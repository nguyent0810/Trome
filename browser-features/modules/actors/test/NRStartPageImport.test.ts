// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  bitsFromTypes,
  bookmarkFolderName,
  checkStartRequest,
  cleanLabel,
  type ImportJob,
  type ImportProfile,
  isCardState,
  isSupportedBrowser,
  judgeType,
  profileOutcome,
  shouldMarkDone,
  summarizeCsvReport,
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
  return checkStartRequest(raw, listed);
}

const CHROME = { source: "chrome", profileId: "Default" };
const EDGE = { source: "chromium-edge", profileId: "Profile 1" };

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
      assertEquals(bitsFromTypes(["history", "bookmarks"]), 0x0024, "bits");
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
    name: "a valid request gives each profile the chosen types it offers",
    fn: () => {
      const result = check({
        profiles: [CHROME, EDGE],
        types: ["passwords", "bookmarks", "formdata", "bookmarks"],
        otherFolderLabel: "Dấu trang khác",
      });
      assert(result.ok, "accepted");
      if (!result.ok) return;
      same(
        result.request.profiles.map((p) => [p.profileId, p.types]),
        [["Default", ["bookmarks", "passwords"]], ["Profile 1", [
          "bookmarks",
        ]]],
        "types per profile",
      );
      assertEquals(
        result.request.profiles[0].otherFolderLabel,
        "Dấu trang khác",
        "label",
      );
    },
  },
  {
    name: "a profile offering none of the types is skipped, not refused",
    fn: () => {
      const result = check({ profiles: [CHROME, EDGE], types: ["history"] });
      assert(result.ok, "accepted");
      if (result.ok) {
        same(
          result.request.profiles.map((p) => p.profileId),
          ["Default"],
          "edge skipped",
        );
      }
      same(
        check({ profiles: [EDGE], types: ["passwords"] }),
        { ok: false, reason: "no-types" },
        "nothing to do",
      );
    },
  },
  {
    name: "unknown browser, profile, duplicate or type is refused",
    fn: () => {
      same(
        check({
          profiles: [{ source: "firefox", profileId: "Default" }],
          types: ["history"],
        }),
        { ok: false, reason: "unknown-source" },
        "firefox",
      );
      same(
        check({
          profiles: [{ source: "chrome", profileId: "Profile 9" }],
          types: ["history"],
        }),
        { ok: false, reason: "unknown-profile" },
        "profile not listed",
      );
      same(
        check({
          profiles: [{ source: "chrome", profileId: "Profile 1" }],
          types: ["history"],
        }),
        { ok: false, reason: "unknown-profile" },
        "profile of another browser",
      );
      same(
        check({ profiles: [CHROME, CHROME], types: ["history"] }),
        { ok: false, reason: "unknown-profile" },
        "same profile twice",
      );
      same(
        check({ profiles: [CHROME], types: ["cookies"] }),
        { ok: false, reason: "unknown-type" },
        "cookies",
      );
      same(
        check({ profiles: [CHROME], types: "history" }),
        { ok: false, reason: "no-types" },
        "types not an array",
      );
      same(
        check({ profiles: [], types: ["history"] }),
        { ok: false, reason: "no-profiles" },
        "no profiles",
      );
      same(
        check({
          profiles: Array.from({ length: 21 }, () => CHROME),
          types: ["history"],
        }),
        { ok: false, reason: "no-profiles" },
        "too many",
      );
      same(check(null), { ok: false, reason: "malformed" }, "null");
    },
  },
  {
    name: "folder label falls back and is cleaned",
    fn: () => {
      const result = check({
        profiles: [CHROME],
        types: ["bookmarks"],
        otherFolderLabel: "\u0000\n  ",
      });
      assert(result.ok, "accepted");
      if (result.ok) {
        assertEquals(
          result.request.profiles[0].otherFolderLabel,
          "Other bookmarks",
          "fallback",
        );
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
    name: "judging a type: locks, undecryptable passwords, counts",
    fn: () => {
      same(
        judgeType("history", false, null, null, true),
        { type: "history", ok: false, count: null, reason: "locked" },
        "history fails while open: locked",
      );
      same(
        judgeType("bookmarks", false, null, null, true),
        { type: "bookmarks", ok: false, count: null },
        "bookmarks are not locked by an open browser",
      );
      same(
        judgeType("history", false, null, null, false),
        { type: "history", ok: false, count: null },
        "closed browser: plain failure",
      );
      same(
        judgeType("passwords", true, 0, 41, false),
        { type: "passwords", ok: false, count: 0, reason: "undecryptable" },
        "0 of 41 passwords is a failure",
      );
      same(
        judgeType("passwords", true, 0, 0, false),
        { type: "passwords", ok: true, count: 0 },
        "nothing to import is fine",
      );
      same(
        judgeType("passwords", true, 0, null, false),
        { type: "passwords", ok: true, count: 0 },
        "unknown availability stays a success",
      );
      same(
        judgeType("history", true, 0, 50, false),
        { type: "history", ok: true, count: 0 },
        "history is not encrypted",
      );
    },
  },
  {
    name: "profile outcome",
    fn: () => {
      const ok = { type: "bookmarks" as const, ok: true, count: 3 };
      const bad = { type: "passwords" as const, ok: false, count: null };
      const locked = { ...bad, reason: "locked" as const };
      assertEquals(profileOutcome([ok]), "ok", "all ok");
      assertEquals(profileOutcome([ok, bad]), "partial", "partial");
      assertEquals(profileOutcome([bad]), "failed", "failed");
      assertEquals(profileOutcome([ok, locked]), "close-browser", "locked");
      assertEquals(profileOutcome([]), "failed", "nothing ran");
    },
  },
  {
    name: "the card is done only when passwords came across too",
    fn: () => {
      const job = (results: ImportJob["entries"][0]["results"], done = true) =>
        ({
          id: 1,
          done,
          entries: [{ ...CHROME, phase: "finished", results }],
        }) as ImportJob;
      const ok = { type: "bookmarks" as const, ok: true, count: 3 };
      const pw = { type: "passwords" as const, ok: true, count: 4 };
      const pwBad = {
        type: "passwords" as const,
        ok: false,
        count: 0,
        reason: "undecryptable" as const,
      };
      assert(shouldMarkDone(job([ok, pw])), "all good");
      assert(!shouldMarkDone(job([ok, pwBad])), "passwords failed");
      assert(!shouldMarkDone(job([ok], false)), "still running");
      assert(
        !shouldMarkDone(job([{ ...ok, ok: false }])),
        "nothing came over",
      );
    },
  },
  {
    name: "CSV report is reduced to counts",
    fn: () => {
      same(
        summarizeCsvReport([
          { result: "added" },
          { result: "added" },
          { result: "modified" },
          { result: "no_change" },
          { result: "error_missing_field" },
          {},
        ]),
        { added: 2, modified: 1, failed: 1 },
        "counts",
      );
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("NRStartPageImport.test.ts", tests);
}
