// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * The privileged import service with stub migrators (no other browser on the
 * machine is read), plus Firefox's real ChromeProfileMigrator pointed at a
 * fake Chrome user-data folder in a temp dir. Bookmarks it adds to this test
 * profile are removed again.
 */

import {
  type ImportBackend,
  importStatus,
  type MigratorLike,
  runImport,
  setImportBackendForTesting,
  type SourceProfile,
} from "../NRStartPageImport.sys.mts";
import { CARD_STATE_PREF } from "../NRStartPageImport.ts";
import {
  assertEquals,
  runTests,
} from "../../../chrome/test/utils/test_harness.ts";

type Bookmarks = {
  toolbarGuid: string;
  unfiledGuid: string;
  TYPE_FOLDER: number;
  insert(info: Record<string, unknown>): Promise<{ guid: string }>;
  remove(guid: string): Promise<unknown>;
  fetch(
    info: Record<string, unknown>,
    onResult?: (item: { guid: string; title: string }) => void,
  ): Promise<{ guid: string; title: string } | null>;
};

type PlacesUtilsLike = {
  bookmarks: Bookmarks;
  promiseBookmarksTree(guid: string): Promise<BookmarkNode>;
};

type BookmarkNode = {
  guid: string;
  title?: string;
  uri?: string;
  children?: BookmarkNode[];
};

const { PlacesUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/PlacesUtils.sys.mjs",
) as { PlacesUtils: PlacesUtilsLike };

const BITS = { history: 0x4, passwords: 0x10, bookmarks: 0x20 };

function same(actual: unknown, expected: unknown, message: string): void {
  assertEquals(JSON.stringify(actual), JSON.stringify(expected), message);
}

type StubOptions = {
  profiles: SourceProfile[];
  bits?: number;
  failing?: number[];
  addBookmarks?: boolean;
};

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
    progress: (type: number, success: boolean | number) => void,
  ) {
    this.calls.push({ items, profile: profile.id });
    for (const bit of [BITS.bookmarks, BITS.passwords, BITS.history]) {
      if (!(items & bit)) continue;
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
      }
      // Like MigratorBase: 1 or 0, not a boolean.
      progress(bit, (this.options.failing ?? []).includes(bit) ? 0 : 1);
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
    importedCount: (key) => (key === "bookmarks" ? 2 : null),
    isRunning: (m) =>
      Promise.resolve(
        [...running].some((key) => migrators[key] === m),
      ),
  };
}

async function toolbarFolders(): Promise<BookmarkNode[]> {
  const tree = await PlacesUtils.promiseBookmarksTree(
    PlacesUtils.bookmarks.toolbarGuid,
  );
  return tree.children ?? [];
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

async function withPrefs(run: () => Promise<void>): Promise<void> {
  const had = Services.prefs.prefHasUserValue(CARD_STATE_PREF);
  const saved = had ? Services.prefs.getStringPref(CARD_STATE_PREF) : "";
  try {
    Services.prefs.clearUserPref(CARD_STATE_PREF);
    await run();
  } finally {
    setImportBackendForTesting(null);
    if (had) Services.prefs.setStringPref(CARD_STATE_PREF, saved);
    else Services.prefs.clearUserPref(CARD_STATE_PREF);
  }
}

export async function runAllTests(): Promise<void> {
  await runTests("NRStartPageImportService.test.mts", [
    {
      name: "a done or dismissed card never wakes the migrators",
      fn: () =>
        withPrefs(async () => {
          const probes = { count: 0 };
          const chrome = new StubMigrator({
            profiles: [{ id: "Default", name: "Cá nhân" }],
          });
          setImportBackendForTesting(backend({ chrome }, new Set(), probes));
          Services.prefs.setStringPref(CARD_STATE_PREF, "dismissed");
          const hidden = await importStatus(false);
          assertEquals(hidden.state, "dismissed", "state");
          assertEquals(hidden.profiles.length, 0, "no profiles");
          assertEquals(probes.count, 0, "no probe");
          const forced = await importStatus(true);
          assertEquals(forced.profiles.length, 1, "forced lists");
          await importStatus(true);
          assertEquals(probes.count, 1, "probed once per session");
        }),
    },
    {
      name:
        "profiles are listed with types and open state; unknown keys skipped",
      fn: () =>
        withPrefs(async () => {
          const chrome = new StubMigrator({
            profiles: [
              { id: "Default", name: "Cá nhân" },
              { id: "Profile 1", name: "Công việc" },
            ],
          });
          const edge = new StubMigrator({
            profiles: [{ id: "Default", name: "Hồ sơ 1" }],
            bits: 0x2, // cookies only: nothing Trome offers
          });
          setImportBackendForTesting(
            backend({ chrome, "chromium-edge": edge }, new Set(["chrome"])),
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
        withPrefs(async () => {
          const chrome = new StubMigrator({
            profiles: [{ id: "Default", name: "Cá nhân" }],
          });
          setImportBackendForTesting(backend({ chrome }));
          for (
            const request of [
              { source: "firefox", profileId: "Default", types: ["history"] },
              { source: "chrome", profileId: "..\\..\\x", types: ["history"] },
              { source: "chrome", profileId: "Default", types: ["cookies"] },
              null,
            ]
          ) {
            const reply = await runImport(request);
            assertEquals(reply.status, "invalid", JSON.stringify(request));
          }
          assertEquals(chrome.calls.length, 0, "migrator never called");
        }),
    },
    {
      name: "two profiles land in two named toolbar folders",
      fn: () =>
        withPrefs(async () => {
          const chrome = new StubMigrator({
            profiles: [
              { id: "Default", name: "Cá nhân" },
              { id: "Profile 1", name: "Công việc" },
            ],
            addBookmarks: true,
            failing: [BITS.passwords],
          });
          setImportBackendForTesting(backend({ chrome }));
          const before = await rootChildren();
          try {
            for (const profileId of ["Default", "Profile 1"]) {
              const reply = await runImport({
                source: "chrome",
                profileId,
                types: ["bookmarks", "passwords"],
                otherFolderLabel: "Dấu trang khác",
              });
              assertEquals(reply.status, "done", "done");
              assertEquals(reply.outcome, "partial", "passwords failed");
              same(
                reply.results,
                [
                  { type: "bookmarks", ok: true, count: 2 },
                  { type: "passwords", ok: false, count: null },
                ],
                "per-type results, counts only",
              );
            }
            assertEquals(chrome.calls[0].items, 0x30, "asked bits");
            const folders = (await toolbarFolders()).filter((n) =>
              n.title?.startsWith("Chrome — ")
            );
            same(
              folders.map((f) => f.title),
              ["Chrome — Cá nhân", "Chrome — Công việc"],
              "one folder per profile",
            );
            const work = folders[1];
            same(
              work.children?.map((c) => c.title),
              ["bar Profile 1", "Dấu trang khác"],
              "toolbar items, then Other bookmarks",
            );
            same(
              work.children?.[1].children?.map((c) => c.uri),
              ["https://example.com/Profile%201/other"],
              "other bookmarks moved into the subfolder",
            );
          } finally {
            await removeAddedSince(before);
          }
        }),
    },
    {
      name: "a failure while the browser is open says close it first",
      fn: () =>
        withPrefs(async () => {
          const chrome = new StubMigrator({
            profiles: [{ id: "Default", name: "Cá nhân" }],
            failing: [BITS.history],
          });
          setImportBackendForTesting(backend({ chrome }, new Set(["chrome"])));
          const reply = await runImport({
            source: "chrome",
            profileId: "Default",
            types: ["history"],
          });
          assertEquals(reply.outcome, "close-browser", "outcome");
        }),
    },
    {
      name: "one import at a time",
      fn: () =>
        withPrefs(async () => {
          let release = () => {};
          const slow: MigratorLike = {
            getSourceProfiles: () => [{ id: "Default", name: "A" }],
            getMigrateData: () => Promise.resolve(BITS.history),
            migrate: (_i, _s, _p, progress) =>
              new Promise<void>((resolve) => {
                release = () => {
                  progress(BITS.history, true);
                  resolve();
                };
              }),
          };
          setImportBackendForTesting(backend({ chrome: slow }));
          const request = {
            source: "chrome",
            profileId: "Default",
            types: ["history"],
          };
          const first = runImport(request);
          // Let the first run reach `migrate`.
          for (let i = 0; i < 20; i++) await Promise.resolve();
          await new Promise((r) => setTimeout(r, 50));
          const second = await runImport(request);
          assertEquals(second.status, "busy", "second refused");
          release();
          assertEquals((await first).status, "done", "first finished");
        }),
    },
    {
      name: "Firefox's Chrome migrator reads a fake user-data folder",
      fn: () =>
        withPrefs(async () => {
          const root = PathUtils.join(
            PathUtils.tempDir,
            `trome-import-fixture-${Date.now()}`,
          );
          const before = await rootChildren();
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
            for (const profileId of ["Default", "Profile 1"]) {
              const reply = await runImport({
                source: "chrome",
                profileId,
                types: ["bookmarks", "history"],
                otherFolderLabel: "Dấu trang khác",
              });
              same(
                reply.results,
                [{ type: "bookmarks", ok: true, count: 1 }],
                `${profileId} imported`,
              );
            }
            const folders = (await toolbarFolders()).filter((n) =>
              n.title?.startsWith("Chrome — ")
            );
            same(
              folders.map((f) => [f.title, f.children?.map((c) => c.uri)]),
              [
                ["Chrome — Cá nhân", ["https://chat.zalo.me/"]],
                ["Chrome — Công việc", ["https://www.messenger.com/"]],
              ],
              "real migrator, one folder per profile",
            );
          } finally {
            await removeAddedSince(before);
            await IOUtils.remove(root, { recursive: true, ignoreAbsent: true });
            if (extHad) Services.prefs.setBoolPref(EXT_PREF, extWas);
            else Services.prefs.clearUserPref(EXT_PREF);
          }
        }),
    },
  ]);
}
