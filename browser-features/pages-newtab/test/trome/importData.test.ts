// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  anyImported,
  canStart,
  cardFinished,
  defaultSelection,
  hasFailures,
  importSheetReducer,
  initialSheet,
  offeredTypes,
  parseCsvReply,
  parseImportStatus,
  parseJobReply,
  parseStartReply,
  passwordsUndecryptable,
  profileKey,
  shouldShowCard,
  singleBrowser,
  startRequest,
  typesFor,
} from "../../src/components/TromeHome/importData.ts";
import type {
  ImportJob,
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

function job(done: boolean, ...entries: ImportJob["entries"]): ImportJob {
  return { id: 7, done, entries };
}

const ok = { type: "bookmarks" as const, ok: true, count: 5 };
const pwBad = {
  type: "passwords" as const,
  ok: false,
  count: 0,
  reason: "undecryptable" as const,
};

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
        job: { id: 3, done: false, entries: [{ source: "chrome" }] },
      }));
      assert(status, "parsed");
      assertEquals(status.state, "", "unknown state reads as new");
      assertEquals(status.busy, true, "busy");
      assertEquals(status.profiles.length, 1, "bad profiles dropped");
      same(status.profiles[0].types, ["bookmarks"], "unknown type dropped");
      same(status.job, { id: 3, done: false, entries: [] }, "bad entry");
      assertEquals(parseImportStatus("nope"), null, "not JSON");
    },
  },
  {
    name: "job, start and CSV replies are parsed defensively",
    fn: () => {
      const j = parseJobReply(JSON.stringify({
        job: {
          id: 1,
          done: true,
          entries: [{
            source: "chrome",
            profileId: "Default",
            phase: "finished",
            outcome: "close-browser",
            results: [
              { type: "bookmarks", ok: true, count: 12.7 },
              {
                type: "passwords",
                ok: false,
                count: -1,
                reason: "undecryptable",
              },
              { type: "cookies", ok: true, count: 3 },
            ],
          }],
        },
      }));
      assert(j, "parsed");
      same(
        j.entries[0].results,
        [
          { type: "bookmarks", ok: true, count: 12 },
          {
            type: "passwords",
            ok: false,
            count: null,
            reason: "undecryptable",
          },
        ],
        "results",
      );
      assertEquals(parseJobReply('{"job":null}'), null, "no job");
      same(
        parseStartReply('{"status":"busy","job":null}'),
        { status: "busy", job: null },
        "busy",
      );
      assertEquals(parseStartReply('{"status":"maybe"}'), null, "bad");
      same(
        parseCsvReply('{"status":"done","added":3,"modified":-2}'),
        { status: "done", added: 3, modified: 0, failed: 0 },
        "csv",
      );
    },
  },
  {
    name: "card shows only with profiles and while not done or hidden",
    fn: () => {
      const base = { busy: false, job: null };
      assert(!shouldShowCard(null), "no answer");
      assert(!shouldShowCard({ ...base, state: "", profiles: [] }), "none");
      assert(shouldShowCard({ ...base, state: "", profiles: [p1] }), "new");
      assert(
        !shouldShowCard({ ...base, state: "dismissed", profiles: [p1] }),
        "dismissed",
      );
      assert(
        !shouldShowCard({ ...base, state: "done", profiles: [p1] }),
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
      same(offeredTypes([p3]), ["bookmarks"], "only what the profile has");
    },
  },
  {
    name: "the start request names checked profiles that have work",
    fn: () => {
      let state = initialSheet([p1, p3]);
      state = run(state, { kind: "toggleType", type: "bookmarks" });
      same(
        startRequest(state, "Dấu trang khác"),
        {
          profiles: [{ source: "chrome", profileId: "Default" }],
          types: ["passwords", "history", "formdata"],
          otherFolderLabel: "Dấu trang khác",
        },
        "edge has nothing left to do",
      );
      same(typesFor(p3, ["bookmarks", "passwords"]), ["bookmarks"], "edge");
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
    name: "a run follows the browser's job: pick → running → done",
    fn: () => {
      const k1 = profileKey(p1);
      const k2 = profileKey(p2);
      const waiting = job(
        false,
        { ...p1, phase: "running", results: [] },
        { ...p2, phase: "waiting", results: [] },
      );
      let state = run(initialSheet([p1, p2]), {
        kind: "started",
        reply: { status: "started", job: waiting },
      });
      assertEquals(state.phase, "running", "running");
      state = run(state, { kind: "toggleProfile", key: k1 });
      assertEquals(state.selected.length, 2, "locked while running");
      state = run(state, {
        kind: "job",
        job: { ...waiting, id: 99, done: true },
      });
      assertEquals(state.phase, "running", "another job is ignored");
      const finished = job(
        true,
        { ...p1, phase: "finished", outcome: "ok", results: [ok] },
        {
          ...p2,
          phase: "finished",
          outcome: "close-browser",
          results: [{
            type: "history",
            ok: false,
            count: null,
            reason: "locked",
          }],
        },
      );
      state = run(state, { kind: "job", job: finished });
      assertEquals(state.phase, "done", "done");
      assert(anyImported(state.job), "something came over");
      assert(hasFailures(state), "one profile failed");
      const retry = run(state, { kind: "retryFailed" });
      assertEquals(retry.phase, "pick", "back to picking");
      same(retry.selected, [k2], "only the failed profile");
      assertEquals(retry.job, null, "old result cleared");
    },
  },
  {
    name: "a refusal is shown, a run started elsewhere is followed",
    fn: () => {
      const refused = run(initialSheet([p1]), {
        kind: "started",
        reply: { status: "busy", job: null },
      });
      assertEquals(refused.phase, "pick", "still picking");
      assertEquals(refused.refused, "busy", "busy shown");
      const lost = run(initialSheet([p1]), { kind: "started", reply: null });
      assertEquals(lost.refused, "invalid", "no answer");
      const other = job(false, { ...p1, phase: "running", results: [] });
      const follow = run(initialSheet([p1]), {
        kind: "started",
        reply: { status: "busy", job: other },
      });
      assertEquals(follow.phase, "running", "follows the other run");
    },
  },
  {
    name: "an unseen finished job opens the sheet on its result",
    fn: () => {
      const done = job(true, {
        ...p1,
        phase: "finished",
        outcome: "ok",
        results: [ok],
      });
      assertEquals(initialSheet([p1], done).phase, "done", "result shown");
    },
  },
  {
    name: "undecryptable passwords keep the card until a CSV brings them",
    fn: () => {
      const done = job(true, {
        ...p1,
        phase: "finished",
        outcome: "partial",
        results: [ok, pwBad],
      });
      let state = initialSheet([p1], done);
      assert(passwordsUndecryptable(state.job), "CSV offered");
      assert(!cardFinished(state.job, state.csv), "card stays");
      state = run(state, { kind: "csvStarted" }, {
        kind: "csvFinished",
        result: { status: "cancelled", added: 0, modified: 0, failed: 0 },
      });
      assert(!cardFinished(state.job, state.csv), "cancelled: still stays");
      state = run(state, { kind: "csvStarted" }, {
        kind: "csvFinished",
        result: { status: "done", added: 41, modified: 0, failed: 0 },
      });
      assert(cardFinished(state.job, state.csv), "now done");
      const noAnswer = run(initialSheet([p1], done), { kind: "csvStarted" }, {
        kind: "csvFinished",
        result: null,
      });
      assert(
        noAnswer.csv.phase === "finished" &&
          noAnswer.csv.result.status === "error",
        "no answer is an error",
      );
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("importData.test.ts", tests);
}
