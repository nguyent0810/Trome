// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * The privileged import service with stub migrators (no other browser on the
 * machine is read), plus Firefox's real ChromeProfileMigrator pointed at a
 * fake Chrome user-data folder in a temp dir. Bookmarks, logins and prefs it
 * changes in this test profile are put back.
 */

import {
  type ImportBackend,
  importPasswordsCsv,
  importStatus,
  jobStatus,
  type MigrateProgress,
  type MigratorLike,
  setImportBackendForTesting,
  type SourceProfile,
  startImport,
  whenJobDoneForTesting,
} from "../NRStartPageImport.sys.mts";
import { CARD_STATE_PREF, type ImportJob } from "../NRStartPageImport.ts";
import {
  assert,
  assertEquals,
  runTests,
} from "../../../chrome/test/utils/test_harness.ts";

type BookmarkNode = {
  guid: string;
  title?: string;
  uri?: string;
  children?: BookmarkNode[];
};

type PlacesUtilsLike = {
  bookmarks: {
    toolbarGuid: string;
    unfiledGuid: string;
    insert(info: Record<string, unknown>): Promise<{ guid: string }>;
    remove(guid: string): Promise<unknown>;
  };
  promiseBookmarksTree(guid: string): Promise<BookmarkNode>;
};

const { PlacesUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/PlacesUtils.sys.mjs",
) as { PlacesUtils: PlacesUtilsLike };

const BITS = { history: 0x4, passwords: 0x10, bookmarks: 0x20 };
const TOOLBAR_PREF = "browser.toolbars.bookmarks.visibility";

function same(actual: unknown, expected: unknown, message: string): void {
  assertEquals(JSON.stringify(actual), JSON.stringify(expected), message);
}

type StubOptions = {
  profiles: SourceProfile[];
  bits?: number;
  failing?: number[];
  addBookmarks?: boolean;
  /** Passwords "available" in the source, reported like MigratorBase. */
  availablePasswords?: number;
  /** Something else saves a toolbar bookmark while history imports. */
  userSavesDuringHistory?: boolean;
  /** Firefox shows the bookmarks toolbar when it imports onto it. */
  showsToolbar?: boolean;
};

const counts: Record<string, number> = {};

class StubMigrator implements MigratorLike {
  calls: { items: number; profile: string }[] = [];
  constructor(private options: StubOptions) {}
  getSourceProfiles() {
    return Promise.resolve(this.options.profiles);
  }
  getMigrateData() {
    return Promise.resolve(
      this.options.bits ?? BITS.bookmarks | BITS.passwords | BITS.history,
    );
  }
  async migrate(
    items: number,
    _startup: boolean,
    profile: SourceProfile,
    progress: MigrateProgress,
  ) {
    this.calls.push({ items, profile: profile.id });
    for (const key of Object.keys(counts)) counts[key] = 0;
    for (const bit of [BITS.bookmarks, BITS.passwords, BITS.history]) {
      if (!(items & bit)) continue;
      let available: number | undefined;
      if (bit === BITS.bookmarks && this.options.addBookmarks) {
        await PlacesUtils.bookmarks.insert({
          parentGuid: PlacesUtils.bookmarks.toolbarGuid,
          url: `https://example.com/${profile.id}/bar`,
          title: `bar ${profile.id}`,
        });
        await PlacesUtils.bookmarks.insert({
          parentGuid: PlacesUtils.bookmarks.unfiledGuid,
          url: `https://example.com/${profile.id}/other`,
          title: `other ${profile.id}`,
        });
        counts.bookmarks = 2;
        if (this.options.showsToolbar) {
          Services.prefs.setStringPref(TOOLBAR_PREF, "always");
        }
      }
      if (bit === BITS.passwords) {
        available = this.options.availablePasswords;
        counts.logins = 0;
      }
      if (bit === BITS.history && this.options.userSavesDuringHistory) {
        // Let the bookmark step's folder work finish first, as the real
        // MigratorBase yields between steps.
        await new Promise((r) => setTimeout(r, 100));
        await PlacesUtils.bookmarks.insert({
          parentGuid: PlacesUtils.bookmarks.toolbarGuid,
          url: "https://example.com/saved-by-user",
          title: "saved by the user",
        });
      }
      // Like MigratorBase: 1 or 0, not a boolean.
      progress(
        bit,
        (this.options.failing ?? []).includes(bit) ? 0 : 1,
        undefined,
        available,
      );
    }
  }
}

function backend(
  migrators: Record<string, MigratorLike>,
  running: Set<string> = new Set(),
  probes = { count: 0 },
): ImportBackend {
  return {
    keys: () => ["firefox", ...Object.keys(migrators)],
    getMigrator: (key) => {
      probes.count++;
      return Promise.resolve(migrators[key] ?? null);
    },
    importedCount: (key) => counts[key] ?? null,
    isRunning: (m) =>
      Promise.resolve([...running].some((key) => migrators[key] === m)),
  };
}

async function toolbarChildren(): Promise<BookmarkNode[]> {
  const tree = await PlacesUtils.promiseBookmarksTree(
    PlacesUtils.bookmarks.toolbarGuid,
  );
  return tree.children ?? [];
}

async function chromeFolders(): Promise<BookmarkNode[]> {
  return (await toolbarChildren()).filter((n) =>
    n.title?.startsWith("Chrome — ")
  );
}

/** Everything directly under the toolbar and "Other bookmarks". */
async function rootChildren(): Promise<Set<string>> {
  const guids = new Set<string>();
  for (
    const root of [
      PlacesUtils.bookmarks.toolbarGuid,
      PlacesUtils.bookmarks.unfiledGuid,
    ]
  ) {
    const tree = await PlacesUtils.promiseBookmarksTree(root);
    for (const child of tree.children ?? []) guids.add(child.guid);
  }
  return guids;
}

/** Remove what a test added to this profile, even when it failed midway. */
async function removeAddedSince(before: Set<string>): Promise<void> {
  for (const guid of await rootChildren()) {
    if (!before.has(guid)) await PlacesUtils.bookmarks.remove(guid);
  }
}

/** Runs with a clean card state and bookmarks put back afterwards. */
async function isolated(run: () => Promise<void>): Promise<void> {
  const had = Services.prefs.prefHasUserValue(CARD_STATE_PREF);
  const saved = had ? Services.prefs.getStringPref(CARD_STATE_PREF) : "";
  const before = await rootChildren();
  try {
    Services.prefs.clearUserPref(CARD_STATE_PREF);
    await run();
  } finally {
    await whenJobDoneForTesting();
    setImportBackendForTesting(null);
    await removeAddedSince(before);
    if (had) Services.prefs.setStringPref(CARD_STATE_PREF, saved);
    else Services.prefs.clearUserPref(CARD_STATE_PREF);
  }
}

async function runToEnd(request: unknown): Promise<ImportJob> {
  const reply = await startImport(request);
  assertEquals(reply.status, "started", "job started");
  const job = await whenJobDoneForTesting();
  assert(job?.done, "job finished");
  return job;
}

const chromeTwo = () =>
  new StubMigrator({
    profiles: [
      { id: "Default", name: "Cá nhân" },
      { id: "Profile 1", name: "Công việc" },
    ],
    addBookmarks: true,
  });

const both = [
  { source: "chrome", profileId: "Default" },
  { source: "chrome", profileId: "Profile 1" },
];

export async function runAllTests(): Promise<void> {
  await runTests("NRStartPageImportService.test.mts", [
    {
      name: "a done or dismissed card never wakes the migrators",
      fn: () =>
        isolated(async () => {
          const probes = { count: 0 };
          setImportBackendForTesting(
            backend({ chrome: chromeTwo() }, new Set(), probes),
          );
          Services.prefs.setStringPref(CARD_STATE_PREF, "dismissed");
          const hidden = await importStatus(false);
          assertEquals(hidden.state, "dismissed", "state");
          assertEquals(hidden.profiles.length, 0, "no profiles");
          assertEquals(probes.count, 0, "no probe");
          Services.prefs.clearUserPref(CARD_STATE_PREF);
          await importStatus(false);
          await importStatus(false);
          assertEquals(probes.count, 1, "Home probes once per session");
          const forced = await importStatus(true);
          assertEquals(forced.profiles.length, 2, "the sheet lists");
          assertEquals(probes.count, 2, "opening the sheet looks again");
        }),
    },
    {
      name:
        "profiles are listed with types and open state; unknown keys skipped",
      fn: () =>
        isolated(async () => {
          const edge = new StubMigrator({
            profiles: [{ id: "Default", name: "Hồ sơ 1" }],
            bits: 0x2, // cookies only: nothing Trome offers
          });
          setImportBackendForTesting(
            backend(
              { chrome: chromeTwo(), "chromium-edge": edge },
              new Set(["chrome"]),
            ),
          );
          const status = await importStatus(false);
          same(
            status.profiles.map((p) => [p.browser, p.profile, p.running]),
            [["Chrome", "Cá nhân", true], ["Chrome", "Công việc", true]],
            "chrome profiles only",
          );
          same(
            status.profiles[0].types,
            ["bookmarks", "passwords", "history"],
            "types",
          );
        }),
    },
    {
      name: "requests outside the listing are refused before any migration",
      fn: () =>
        isolated(async () => {
          const chrome = chromeTwo();
          setImportBackendForTesting(backend({ chrome }));
          for (
            const request of [
              {
                profiles: [{ source: "firefox", profileId: "Default" }],
                types: ["history"],
              },
              {
                profiles: [{ source: "chrome", profileId: "..\\..\\x" }],
                types: ["history"],
              },
              { profiles: both, types: ["cookies"] },
              null,
            ]
          ) {
            const reply = await startImport(request);
            assertEquals(reply.status, "invalid", JSON.stringify(request));
          }
          assertEquals(chrome.calls.length, 0, "migrator never called");
        }),
    },
    {
      name: "two profiles land in two named toolbar folders; one job",
      fn: () =>
        isolated(async () => {
          const chrome = chromeTwo();
          setImportBackendForTesting(backend({ chrome }));
          const job = await runToEnd({
            profiles: both,
            types: ["bookmarks", "passwords"],
            otherFolderLabel: "Dấu trang khác",
          });
          same(
            job.entries.map((e) => [e.profileId, e.phase, e.outcome]),
            [["Default", "finished", "ok"], ["Profile 1", "finished", "ok"]],
            "both finished",
          );
          same(
            job.entries[0].results,
            [
              { type: "bookmarks", ok: true, count: 2 },
              { type: "passwords", ok: true, count: 0 },
            ],
            "per-type results, counts only",
          );
          assertEquals(chrome.calls[0].items, 0x30, "asked bits");
          const folders = await chromeFolders();
          same(
            folders.map((f) => f.title),
            ["Chrome — Cá nhân", "Chrome — Công việc"],
            "one folder per profile",
          );
          same(
            folders[1].children?.map((c) => c.title),
            ["bar Profile 1", "Dấu trang khác"],
            "toolbar items, then Other bookmarks",
          );
          same(
            folders[1].children?.[1].children?.map((c) => c.uri),
            ["https://example.com/Profile%201/other"],
            "other bookmarks moved into the subfolder",
          );
          assertEquals(
            Services.prefs.getStringPref(CARD_STATE_PREF, ""),
            "done",
            "the parent marks the card done",
          );
        }),
    },
    {
      name: "a bookmark saved during the history step is left alone",
      fn: () =>
        isolated(async () => {
          const chrome = new StubMigrator({
            profiles: [{ id: "Default", name: "Cá nhân" }],
            addBookmarks: true,
            userSavesDuringHistory: true,
          });
          setImportBackendForTesting(backend({ chrome }));
          await runToEnd({
            profiles: [both[0]],
            types: ["bookmarks", "history"],
          });
          const top = await toolbarChildren();
          assert(
            top.some((n) => n.uri === "https://example.com/saved-by-user"),
            "still directly on the toolbar",
          );
          const [folder] = await chromeFolders();
          assert(
            !JSON.stringify(folder).includes("saved-by-user"),
            "not swept into the import folder",
          );
        }),
    },
    {
      name: "importing a profile again reuses its folder and skips duplicates",
      fn: () =>
        isolated(async () => {
          setImportBackendForTesting(backend({ chrome: chromeTwo() }));
          const request = { profiles: [both[0]], types: ["bookmarks"] };
          await runToEnd(request);
          const again = await runToEnd(request);
          same(
            again.entries[0].results,
            [{ type: "bookmarks", ok: true, count: 0 }],
            "nothing new counted",
          );
          const folders = await chromeFolders();
          assertEquals(folders.length, 1, "one folder");
          same(
            folders[0].children?.map((c) => c.title),
            ["bar Default", "Other bookmarks"],
            "no duplicate entries",
          );
          same(
            folders[0].children?.[1].children?.map((c) => c.title),
            ["other Default"],
            "no duplicate in the subfolder",
          );
          const tree = await PlacesUtils.promiseBookmarksTree(
            PlacesUtils.bookmarks.unfiledGuid,
          );
          assert(
            !(tree.children ?? []).some((c) => c.title === "other Default"),
            "nothing left behind in Other bookmarks",
          );
        }),
    },
    {
      name: "passwords that could not be decrypted fail; card not done",
      fn: () =>
        isolated(async () => {
          const chrome = new StubMigrator({
            profiles: [{ id: "Default", name: "Cá nhân" }],
            addBookmarks: true,
            availablePasswords: 41,
          });
          setImportBackendForTesting(backend({ chrome }));
          const job = await runToEnd({
            profiles: [both[0]],
            types: ["bookmarks", "passwords"],
          });
          same(
            job.entries[0].results[1],
            { type: "passwords", ok: false, count: 0, reason: "undecryptable" },
            "0 of 41",
          );
          assertEquals(job.entries[0].outcome, "partial", "partial");
          assertEquals(
            Services.prefs.getStringPref(CARD_STATE_PREF, ""),
            "",
            "card stays",
          );
        }),
    },
    {
      name: "only lock-bound types say close the browser",
      fn: () =>
        isolated(async () => {
          const bookmarksFail = new StubMigrator({
            profiles: [{ id: "Default", name: "A" }],
            failing: [BITS.bookmarks],
          });
          setImportBackendForTesting(
            backend({ chrome: bookmarksFail }, new Set(["chrome"])),
          );
          let job = await runToEnd({
            profiles: [both[0]],
            types: ["bookmarks"],
          });
          assertEquals(job.entries[0].outcome, "failed", "plain failure");
          const historyFail = new StubMigrator({
            profiles: [{ id: "Default", name: "A" }],
            failing: [BITS.history],
          });
          setImportBackendForTesting(
            backend({ chrome: historyFail }, new Set(["chrome"])),
          );
          job = await runToEnd({ profiles: [both[0]], types: ["history"] });
          assertEquals(job.entries[0].outcome, "close-browser", "locked");
        }),
    },
    {
      name: "the job runs on its own, one at a time, and is shown once",
      fn: () =>
        isolated(async () => {
          let release = () => {};
          const slow: MigratorLike = {
            getSourceProfiles: () => [{ id: "Default", name: "A" }],
            getMigrateData: () => Promise.resolve(BITS.history),
            migrate: (_i, _s, _p, progress) =>
              new Promise<void>((resolve) => {
                release = () => {
                  progress(BITS.history, 1);
                  resolve();
                };
              }),
          };
          setImportBackendForTesting(backend({ chrome: slow }));
          const request = { profiles: [both[0]], types: ["history"] };
          const first = await startImport(request);
          assertEquals(first.status, "started", "started");
          await new Promise((r) => setTimeout(r, 50));
          assertEquals(
            jobStatus(false).job?.entries[0].phase,
            "running",
            "a page can follow it",
          );
          const second = await startImport(request);
          assertEquals(second.status, "busy", "second refused");
          assert((await importStatus(true)).busy, "status says busy");
          release();
          await whenJobDoneForTesting();
          assert((await importStatus(false)).job?.done, "result kept");
          assert(jobStatus(true).job?.done, "shown and acknowledged");
          assertEquals(
            (await importStatus(false)).job,
            null,
            "not offered again",
          );
        }),
    },
    {
      name: "the bookmarks toolbar keeps the visibility the user chose",
      fn: () =>
        isolated(async () => {
          const had = Services.prefs.prefHasUserValue(TOOLBAR_PREF);
          const was = Services.prefs.getStringPref(TOOLBAR_PREF, "newtab");
          try {
            Services.prefs.setStringPref(TOOLBAR_PREF, "never");
            const chrome = new StubMigrator({
              profiles: [{ id: "Default", name: "A" }],
              addBookmarks: true,
              showsToolbar: true,
            });
            setImportBackendForTesting(backend({ chrome }));
            await runToEnd({ profiles: [both[0]], types: ["bookmarks"] });
            assertEquals(
              Services.prefs.getStringPref(TOOLBAR_PREF, ""),
              "never",
              "restored",
            );
          } finally {
            if (had) Services.prefs.setStringPref(TOOLBAR_PREF, was);
            else Services.prefs.clearUserPref(TOOLBAR_PREF);
          }
        }),
    },
    {
      name: "a password CSV is imported and only counts come back",
      fn: () =>
        isolated(async () => {
          const origin = "https://trome-csv-test.example";
          const path = PathUtils.join(
            PathUtils.tempDir,
            `trome-passwords-${Date.now()}.csv`,
          );
          const logins = Services.logins as unknown as {
            getAllLogins(): Promise<{ origin: string }[]>;
            removeLoginAsync(login: unknown): Promise<void>;
          };
          const clear = async () => {
            for (const login of await logins.getAllLogins()) {
              if (login.origin === origin) await logins.removeLoginAsync(login);
            }
          };
          try {
            await clear();
            await IOUtils.writeUTF8(
              path,
              `name,url,username,password,note\ntrome,${origin}/login,an,pw-1,\n`,
            );
            const reply = await importPasswordsCsv(path);
            same(
              reply,
              { status: "done", added: 1, modified: 0, failed: 0 },
              "counts only",
            );
            const bad = await importPasswordsCsv(path + ".missing.csv");
            assertEquals(bad.status, "error", "unreadable file");
          } finally {
            await clear();
            await IOUtils.remove(path, { ignoreAbsent: true });
          }
        }),
    },
    {
      name: "Firefox's Chrome migrator reads a fake user-data folder",
      fn: () =>
        isolated(async () => {
          const root = PathUtils.join(
            PathUtils.tempDir,
            `trome-import-fixture-${Date.now()}`,
          );
          // The extensions resource lists the real Chrome's Extensions folder
          // whatever the data path; keep it off so only the fixture is read.
          const EXT_PREF = "browser.migrate.chrome.extensions.enabled";
          const extHad = Services.prefs.prefHasUserValue(EXT_PREF);
          const extWas = Services.prefs.getBoolPref(EXT_PREF, false);
          Services.prefs.setBoolPref(EXT_PREF, false);
          try {
            await IOUtils.writeJSON(PathUtils.join(root, "Local State"), {
              profile: {
                info_cache: {
                  "Default": { name: "Cá nhân" },
                  "Profile 1": { name: "Công việc" },
                },
              },
            });
            for (
              const [id, url] of [
                ["Default", "https://chat.zalo.me/"],
                ["Profile 1", "https://www.messenger.com/"],
              ]
            ) {
              await IOUtils.writeJSON(PathUtils.join(root, id, "Bookmarks"), {
                version: 1,
                roots: {
                  bookmark_bar: {
                    type: "folder",
                    children: [{ type: "url", name: `bm ${id}`, url }],
                  },
                  other: { type: "folder", children: [] },
                  synced: { type: "folder", children: [] },
                },
              });
            }
            const { ChromeProfileMigrator } = ChromeUtils.importESModule(
              "moz-src:///browser/components/migration/ChromeProfileMigrator.sys.mjs",
            ) as { ChromeProfileMigrator: new () => MigratorLike };
            const migrator = new ChromeProfileMigrator() as MigratorLike & {
              _chromeUserDataPath: string;
            };
            migrator._chromeUserDataPath = root;
            const { MigrationUtils } = ChromeUtils.importESModule(
              "moz-src:///browser/components/migration/MigrationUtils.sys.mjs",
            ) as { MigrationUtils: { getImportedCount(k: string): number } };
            setImportBackendForTesting({
              keys: () => ["chrome"],
              getMigrator: () => Promise.resolve(migrator),
              importedCount: (k) => MigrationUtils.getImportedCount(k),
              isRunning: () => Promise.resolve(false),
            });
            const status = await importStatus(true);
            same(
              status.profiles.map((p) => [p.profileId, p.profile, p.types]),
              [
                ["Default", "Cá nhân", ["bookmarks"]],
                ["Profile 1", "Công việc", ["bookmarks"]],
              ],
              "profiles from Local State",
            );
            const job = await runToEnd({
              profiles: both,
              types: ["bookmarks", "history"],
              otherFolderLabel: "Dấu trang khác",
            });
            same(
              job.entries.map((e) => e.results),
              [
                [{ type: "bookmarks", ok: true, count: 1 }],
                [{ type: "bookmarks", ok: true, count: 1 }],
              ],
              "both imported",
            );
            same(
              (await chromeFolders()).map((
                f,
              ) => [f.title, f.children?.map((c) => c.uri)]),
              [
                ["Chrome — Cá nhân", ["https://chat.zalo.me/"]],
                ["Chrome — Công việc", ["https://www.messenger.com/"]],
              ],
              "real migrator, one folder per profile",
            );
          } finally {
            await IOUtils.remove(root, { recursive: true, ignoreAbsent: true });
            if (extHad) Services.prefs.setBoolPref(EXT_PREF, extWas);
            else Services.prefs.clearUserPref(EXT_PREF);
          }
        }),
    },
  ]);
}
