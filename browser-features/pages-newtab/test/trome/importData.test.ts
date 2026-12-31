// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  anyImported,
  canStart,
  defaultSelection,
  hasFailures,
  importSheetReducer,
  initialSheet,
  offeredTypes,
  parseImportStatus,
  parseRunReply,
  profileKey,
  shouldShowCard,
  singleBrowser,
  typesFor,
} from "../../src/components/TromeHome/importData.ts";
import type {
  ImportProfile,
  ImportSheetAction,
  ImportSheetState,
} from "../../src/components/TromeHome/types.ts";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";

function same(actual: unknown, expected: unknown, message: string): void {
  assertEquals(JSON.stringify(actual), JSON.stringify(expected), message);
}

function profile(overrides: Partial<ImportProfile> = {}): ImportProfile {
  return {
    source: "chrome",
    profileId: "Default",
    browser: "Chrome",
    profile: "Cá nhân",
    types: ["bookmarks", "passwords", "history", "formdata", "payments"],
    running: false,
    ...overrides,
  };
}

const p1 = profile();
const p2 = profile({ profileId: "Profile 1", profile: "Công việc" });
const p3 = profile({
  source: "chromium-edge",
  browser: "Edge",
  profileId: "Default",
  profile: "Edge",
  types: ["bookmarks"],
});

function run(
  state: ImportSheetState,
  ...actions: ImportSheetAction[]
): ImportSheetState {
  return actions.reduce(importSheetReducer, state);
}

const tests: TestCase[] = [
  {
    name: "status reply is parsed defensively",
    fn: () => {
      const status = parseImportStatus(JSON.stringify({
        state: "weird",
        busy: true,
        profiles: [
          { ...p1, types: ["bookmarks", "cookies"] },
          { source: "chrome" },
          { ...p2, types: ["cookies"] },
        ],
      }));
      assert(status, "parsed");
      assertEquals(status.state, "", "unknown state reads as new");
      assertEquals(status.busy, true, "busy");
      assertEquals(status.profiles.length, 1, "bad profiles dropped");
      same(status.profiles[0].types, ["bookmarks"], "unknown type dropped");
      assertEquals(parseImportStatus("nope"), null, "not JSON");
      assertEquals(parseImportStatus(""), null, "empty");
    },
  },
  {
    name: "run reply is parsed defensively",
    fn: () => {
      const reply = parseRunReply(JSON.stringify({
        status: "done",
        outcome: "close-browser",
        results: [
          { type: "bookmarks", ok: true, count: 12.7 },
          { type: "passwords", ok: false, count: -1 },
          { type: "cookies", ok: true, count: 3 },
        ],
      }));
      assert(reply, "parsed");
      assertEquals(reply.outcome, "close-browser", "outcome");
      same(
        reply.results,
        [
          { type: "bookmarks", ok: true, count: 12 },
          { type: "passwords", ok: false, count: null },
        ],
        "results",
      );
      assertEquals(parseRunReply('{"status":"maybe"}'), null, "bad status");
    },
  },
  {
    name: "card shows only with profiles and while not done or hidden",
    fn: () => {
      assert(!shouldShowCard(null), "no answer");
      assert(
        !shouldShowCard({ state: "", busy: false, profiles: [] }),
        "nothing",
      );
      assert(
        shouldShowCard({ state: "", busy: false, profiles: [p1] }),
        "new",
      );
      assert(
        !shouldShowCard({ state: "dismissed", busy: false, profiles: [p1] }),
        "dismissed",
      );
      assert(
        !shouldShowCard({ state: "done", busy: false, profiles: [p1] }),
        "done",
      );
    },
  },
  {
    name: "title names the browser only when there is one",
    fn: () => {
      assertEquals(singleBrowser([p1, p2]), "Chrome", "one browser");
      assertEquals(singleBrowser([p1, p3]), null, "two browsers");
    },
  },
  {
    name: "up to three profiles start checked, more start unchecked",
    fn: () => {
      same(defaultSelection([p1, p2, p3]), [p1, p2, p3].map(profileKey), "3");
      const many = [1, 2, 3, 4].map((n) =>
        profile({ profileId: `Profile ${n}` })
      );
      same(defaultSelection(many), [], "4");
    },
  },
  {
    name: "payments and extensions start off; unoffered types are hidden",
    fn: () => {
      const state = initialSheet([
        p1,
        profile({ profileId: "X", types: ["bookmarks", "extensions"] }),
      ]);
      same(
        offeredTypes(state.profiles),
        [
          "bookmarks",
          "passwords",
          "history",
          "formdata",
          "payments",
          "extensions",
        ],
        "offered",
      );
      same(
        state.types,
        ["bookmarks", "passwords", "history", "formdata"],
        "on by default",
      );
      same(
        offeredTypes([p3]),
        ["bookmarks"],
        "only what the profile has",
      );
    },
  },
  {
    name: "types asked per profile are chosen and offered",
    fn: () => {
      same(
        typesFor(p3, ["bookmarks", "passwords"]),
        ["bookmarks"],
        "edge has bookmarks only",
      );
      same(typesFor(p1, []), [], "nothing chosen");
    },
  },
  {
    name: "toggling profiles and types",
    fn: () => {
      let state = initialSheet([p1, p2]);
      state = run(state, { kind: "toggleProfile", key: profileKey(p1) });
      same(state.selected, [profileKey(p2)], "p1 off");
      state = run(state, { kind: "toggleProfile", key: "unknown" });
      same(state.selected, [profileKey(p2)], "unknown key ignored");
      state = run(state, { kind: "selectAll", on: true });
      assertEquals(state.selected.length, 2, "all");
      state = run(state, { kind: "toggleType", type: "payments" });
      assert(state.types.includes("payments"), "payments on");
      same(
        state.types,
        ["bookmarks", "passwords", "history", "formdata", "payments"],
        "kept in sheet order",
      );
      state = run(state, { kind: "selectAll", on: false });
      assert(!canStart(state), "nothing checked");
    },
  },
  {
    name: "cannot start when no checked profile offers a chosen type",
    fn: () => {
      let state = initialSheet([p3]);
      state = run(state, { kind: "toggleType", type: "bookmarks" });
      assert(!canStart(state), "edge without bookmarks");
      const started = run(state, { kind: "start" });
      assertEquals(started.phase, "pick", "start refused");
    },
  },
  {
    name: "a run goes pick → running → done with per-profile results",
    fn: () => {
      const k1 = profileKey(p1);
      const k2 = profileKey(p2);
      let state = run(initialSheet([p1, p2]), { kind: "start" });
      assertEquals(state.phase, "running", "running");
      same(state.runs[k1], { phase: "waiting" }, "queued");
      state = run(state, { kind: "toggleProfile", key: k1 });
      assertEquals(state.selected.length, 2, "locked while running");
      state = run(
        state,
        { kind: "profileStarted", key: k1 },
        {
          kind: "profileFinished",
          key: k1,
          reply: {
            status: "done",
            outcome: "ok",
            results: [{ type: "bookmarks", ok: true, count: 5 }],
          },
        },
        { kind: "profileStarted", key: k2 },
        {
          kind: "profileFinished",
          key: k2,
          reply: {
            status: "done",
            outcome: "close-browser",
            results: [{ type: "history", ok: false, count: null }],
          },
        },
        { kind: "finish" },
      );
      assertEquals(state.phase, "done", "done");
      assert(anyImported(state), "something came over");
      assert(hasFailures(state), "one profile failed");
      const retry = run(state, { kind: "retryFailed" });
      assertEquals(retry.phase, "pick", "back to picking");
      same(retry.selected, [k2], "only the failed profile");
      assert(!(k2 in retry.runs), "its old result cleared");
    },
  },
  {
    name: "no answer or a refusal counts as an error, not a success",
    fn: () => {
      const k1 = profileKey(p1);
      let state = run(initialSheet([p1]), { kind: "start" });
      state = run(
        state,
        { kind: "profileFinished", key: k1, reply: null },
        { kind: "finish" },
      );
      const result = state.runs[k1];
      assert(result.phase === "finished", "finished");
      assertEquals(result.outcome, "error", "error");
      assert(!anyImported(state), "nothing imported");
      const busy = run(
        run(initialSheet([p1]), { kind: "start" }),
        { kind: "profileFinished", key: k1, reply: { status: "busy" } },
      ).runs[k1];
      assert(busy.phase === "finished" && busy.outcome === "busy", "busy");
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("importData.test.ts", tests);
}
