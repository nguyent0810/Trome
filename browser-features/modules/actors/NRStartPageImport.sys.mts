/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The privileged half of "bring your data over" on Trome Home. Firefox's own
 * migrators (MigrationUtils, ChromeProfileMigrator and its Edge/Brave/Opera/
 * Vivaldi siblings) do the reading and writing; this module only
 *
 * - lists the profiles of the supported browsers when the page asks (the
 *   Home card asks only while it is not done or dismissed, once per session;
 *   opening the sheet looks again),
 * - runs the checked profiles one after another as one job that lives here,
 *   so closing or reloading the tab neither stops it nor loses its result,
 * - moves each profile's new bookmarks into "<Browser> — <Profile>" as soon
 *   as the bookmarks step ends, reusing that folder and skipping addresses it
 *   already holds when the same profile is imported again,
 * - imports a Chrome password CSV the user picks, as a fallback for
 *   passwords Firefox cannot decrypt,
 * - answers with names, counts and statuses only, never the data itself.
 */

import {
  bitsFromTypes,
  bookmarkFolderName,
  BROWSER_LABELS,
  CARD_STATE_PREF,
  type CardState,
  checkStartRequest,
  COUNT_KEYS,
  type CsvImportReply,
  type ImportJob,
  type ImportProfile,
  type ImportRequest,
  type ImportType,
  isCardState,
  isSupportedBrowser,
  judgeType,
  profileOutcome,
  shouldMarkDone,
  summarizeCsvReport,
  TYPE_BITS,
  type TypeResult,
  typesFromBits,
} from "./NRStartPageImport.ts";

export type SourceProfile = { id: string; name: string };

/** Firefox's progress callback: type bit, 1/0 success, details, available. */
export type MigrateProgress = (
  type: number,
  success: boolean | number,
  details?: unknown,
  available?: number,
) => void;

/** The part of a Firefox `MigratorBase` this module uses. */
export interface MigratorLike {
  getSourceProfiles(): Promise<SourceProfile[] | null> | SourceProfile[] | null;
  getMigrateData(profile: SourceProfile): Promise<number>;
  migrate(
    items: number,
    startup: boolean,
    profile: SourceProfile,
    progress: MigrateProgress,
  ): Promise<void>;
  _getChromeUserDataPathIfExists?: () => Promise<string | null>;
}

/** Where migrators come from; tests swap in stubs. */
export interface ImportBackend {
  keys(): string[];
  getMigrator(key: string): Promise<MigratorLike | null>;
  /** Items the last `migrate` added for a `_importQuantities` key. */
  importedCount(countKey: string): number | null;
  /** Whether the source browser has its profile lock (it is open). */
  isRunning(migrator: MigratorLike): Promise<boolean>;
  /** Drop what a migrator remembered so a new look finds new profiles. */
  forget?(migrator: MigratorLike): void;
}

const MIGRATION_UTILS =
  "moz-src:///browser/components/migration/MigrationUtils.sys.mjs";

type MigrationUtilsModule = {
  MigrationUtils: {
    availableMigratorKeys: string[];
    getMigrator(key: string): Promise<MigratorLike | null>;
    getImportedCount(type: string): number;
  };
};

function migrationUtils(): MigrationUtilsModule["MigrationUtils"] {
  return (ChromeUtils.importESModule(MIGRATION_UTILS) as MigrationUtilsModule)
    .MigrationUtils;
}

/**
 * Chromium keeps `lockfile` (Windows) or `SingletonLock` (Linux, macOS) in
 * its user data folder while it runs. Only their presence is checked.
 */
async function chromiumIsRunning(migrator: MigratorLike): Promise<boolean> {
  try {
    const dataPath = await migrator._getChromeUserDataPathIfExists?.();
    if (!dataPath) return false;
    for (const name of ["lockfile", "SingletonLock"]) {
      if (await IOUtils.exists(PathUtils.join(dataPath, name))) return true;
    }
  } catch {
    // Unknown: say "not running" and let the result speak.
  }
  return false;
}

const firefoxBackend: ImportBackend = {
  keys: () => migrationUtils().availableMigratorKeys,
  getMigrator: (key) => migrationUtils().getMigrator(key),
  importedCount: (countKey) => {
    try {
      return migrationUtils().getImportedCount(countKey);
    } catch {
      return null;
    }
  },
  isRunning: chromiumIsRunning,
  forget: (migrator) => {
    // ChromeProfileMigrator caches its profile list and resources.
    const m = migrator as unknown as Record<string, unknown>;
    delete m.__sourceProfiles;
    m._resourcesByProfile = null;
  },
};

type Listing = {
  profiles: ImportProfile[];
  sources: Map<string, { migrator: MigratorLike; profiles: SourceProfile[] }>;
};

let backend: ImportBackend = firefoxBackend;
let listing: Promise<Listing> | null = null;
let job: (ImportJob & { acknowledged: boolean }) | null = null;
let csvBusy = false;
let nextJobId = 1;

function busy(): boolean {
  return job !== null && !job.done;
}

/** Tests: use stub migrators (or Firefox's again with `null`). */
export function setImportBackendForTesting(next: ImportBackend | null): void {
  backend = next ?? firefoxBackend;
  listing = null;
  job = null;
  csvBusy = false;
}

async function probe(): Promise<Listing> {
  const result: Listing = { profiles: [], sources: new Map() };
  const keys = backend.keys().filter(isSupportedBrowser);
  for (const key of keys) {
    let migrator: MigratorLike | null = null;
    try {
      migrator = await backend.getMigrator(key);
    } catch (error) {
      console.error(`[TromeImport] ${key} migrator failed:`, error);
    }
    if (!migrator) continue;
    let profiles: SourceProfile[] = [];
    try {
      profiles = (await migrator.getSourceProfiles()) ?? [];
    } catch (error) {
      console.error(`[TromeImport] ${key} profiles failed:`, error);
    }
    const kept: SourceProfile[] = [];
    for (const profile of profiles) {
      if (typeof profile?.id !== "string") continue;
      let bits = 0;
      try {
        bits = await migrator.getMigrateData(profile);
      } catch (error) {
        console.error(`[TromeImport] ${key} data types failed:`, error);
      }
      const types = typesFromBits(bits);
      if (types.length === 0) continue;
      kept.push(profile);
      result.profiles.push({
        source: key,
        profileId: profile.id,
        browser: BROWSER_LABELS[key],
        profile: String(profile.name ?? profile.id),
        types,
        running: false,
      });
    }
    if (kept.length) result.sources.set(key, { migrator, profiles: kept });
  }
  return result;
}

function currentListing(): Promise<Listing> {
  if (!listing) {
    listing = probe().catch((error) => {
      console.error("[TromeImport] Listing failed:", error);
      return { profiles: [], sources: new Map() };
    });
  }
  return listing;
}

/** Look again (the sheet opened): new browsers and profiles show up. */
async function relist(): Promise<Listing> {
  if (busy() || !listing) return currentListing();
  const old = await listing;
  for (const { migrator } of old.sources.values()) {
    try {
      backend.forget?.(migrator);
    } catch {
      // A migrator without caches.
    }
  }
  listing = null;
  return currentListing();
}

async function withRunning(list: Listing): Promise<ImportProfile[]> {
  const running = new Map<string, boolean>();
  for (const [key, { migrator }] of list.sources) {
    running.set(key, await backend.isRunning(migrator));
  }
  return list.profiles.map((p) => ({
    ...p,
    running: running.get(p.source) === true,
  }));
}

export function readCardState(): CardState {
  const value = Services.prefs.getStringPref(CARD_STATE_PREF, "");
  return isCardState(value) ? value : "";
}

export function writeCardState(value: unknown): boolean {
  if (!isCardState(value)) return false;
  Services.prefs.setStringPref(CARD_STATE_PREF, value);
  return true;
}

/** The job, as the page sees it (no internal flags). */
function publicJob(): ImportJob | null {
  if (!job) return null;
  return {
    id: job.id,
    done: job.done,
    entries: job.entries.map((e) => ({ ...e, results: [...e.results] })),
  };
}

/** A running job, or a finished one no page has shown yet. */
function pendingJob(): ImportJob | null {
  return job && (!job.done || !job.acknowledged) ? publicJob() : null;
}

export type ImportStatusReply = {
  state: CardState;
  busy: boolean;
  profiles: ImportProfile[];
  job: ImportJob | null;
};

/**
 * What the Home card needs. Without `force`, a done or dismissed card costs
 * one pref read and never wakes the migrators. With `force` (the sheet
 * opens) the browsers are looked at again.
 */
export async function importStatus(force: boolean): Promise<ImportStatusReply> {
  const state = readCardState();
  if (state !== "" && !force) {
    return { state, busy: busy(), profiles: [], job: pendingJob() };
  }
  const list = force ? await relist() : await currentListing();
  return {
    state,
    busy: busy(),
    profiles: await withRunning(list),
    job: pendingJob(),
  };
}

/**
 * The current job for a page that is watching it. `ack` once it showed a
 * finished job, so the next open starts fresh.
 */
export function jobStatus(ack: boolean): { job: ImportJob | null } {
  const reply = { job: publicJob() };
  if (ack && job?.done) job.acknowledged = true;
  return reply;
}

// ---- bookmarks: one folder per profile ------------------------------------

type BookmarkNode = {
  guid: string;
  title?: string;
  uri?: string;
  children?: BookmarkNode[];
};

type PlacesModule = {
  PlacesUtils: {
    promiseDBConnection(): Promise<{
      executeCached(
        sql: string,
        params: Record<string, string | number>,
      ): Promise<{ getResultByName(name: string): unknown }[]>;
    }>;
    promiseBookmarksTree(guid: string): Promise<BookmarkNode | null>;
    bookmarks: {
      toolbarGuid: string;
      unfiledGuid: string;
      TYPE_FOLDER: number;
      DEFAULT_INDEX: number;
      insert(info: Record<string, unknown>): Promise<{ guid: string }>;
      remove(guid: string): Promise<unknown>;
      moveToFolder(
        guids: string[],
        parentGuid: string,
        index: number,
      ): Promise<unknown>;
    };
  };
};

function places(): PlacesModule["PlacesUtils"] {
  return (ChromeUtils.importESModule(
    "resource://gre/modules/PlacesUtils.sys.mjs",
  ) as PlacesModule).PlacesUtils;
}

async function childGuids(parentGuid: string): Promise<string[]> {
  const db = await places().promiseDBConnection();
  const rows = await db.executeCached(
    `SELECT b.guid FROM moz_bookmarks b
       JOIN moz_bookmarks p ON p.id = b.parent
      WHERE p.guid = :parent
      ORDER BY b.position`,
    { parent: parentGuid },
  );
  return rows.map((row) => String(row.getResultByName("guid")));
}

/** A direct child folder called `title`, if there is one. */
async function childFolder(
  parentGuid: string,
  title: string,
): Promise<string | null> {
  const db = await places().promiseDBConnection();
  const rows = await db.executeCached(
    `SELECT b.guid FROM moz_bookmarks b
       JOIN moz_bookmarks p ON p.id = b.parent
      WHERE p.guid = :parent AND b.type = :folder AND b.title = :title
      ORDER BY b.position LIMIT 1`,
    { parent: parentGuid, folder: places().bookmarks.TYPE_FOLDER, title },
  );
  return rows.length ? String(rows[0].getResultByName("guid")) : null;
}

async function folderUnder(parentGuid: string, title: string) {
  const found = await childFolder(parentGuid, title);
  if (found) return found;
  const bookmarks = places().bookmarks;
  return (await bookmarks.insert({
    parentGuid,
    type: bookmarks.TYPE_FOLDER,
    title,
  })).guid;
}

function collectUrls(node: BookmarkNode | null, into: Set<string>): void {
  if (!node) return;
  if (node.uri) into.add(node.uri);
  for (const child of node.children ?? []) collectUrls(child, into);
}

/**
 * Remove bookmarks under `guid` whose address is already in `known`, and
 * folders left empty by that. Returns how many bookmarks went and whether
 * `guid` itself is gone.
 */
async function pruneKnown(
  node: BookmarkNode,
  known: Set<string>,
): Promise<{ removed: number; gone: boolean }> {
  const bookmarks = places().bookmarks;
  if (node.uri) {
    if (!known.has(node.uri)) return { removed: 0, gone: false };
    await bookmarks.remove(node.guid);
    return { removed: 1, gone: true };
  }
  const children = node.children ?? [];
  let removed = 0;
  let left = children.length;
  for (const child of children) {
    const r = await pruneKnown(child, known);
    removed += r.removed;
    if (r.gone) left--;
  }
  if (removed > 0 && left === 0) {
    await bookmarks.remove(node.guid);
    return { removed, gone: true };
  }
  return { removed, gone: false };
}

export type RootSnapshot = { toolbar: Set<string>; other: Set<string> };

export async function snapshotRoots(): Promise<RootSnapshot> {
  const { toolbarGuid, unfiledGuid } = places().bookmarks;
  return {
    toolbar: new Set(await childGuids(toolbarGuid)),
    other: new Set(await childGuids(unfiledGuid)),
  };
}

/**
 * Move what the migrator just added to the toolbar and "Other bookmarks"
 * into "<Browser> — <Profile>" on the toolbar (the latter in a subfolder).
 * An existing folder of that name is reused and addresses it already holds
 * are dropped. Returns how many duplicates were dropped.
 */
export async function gatherNewBookmarks(
  before: RootSnapshot,
  folderName: string,
  otherLabel: string,
): Promise<number> {
  const bookmarks = places().bookmarks;
  const fresh = async (root: string, seen: Set<string>) =>
    (await childGuids(root)).filter((guid) => !seen.has(guid));
  const toolbar = await fresh(bookmarks.toolbarGuid, before.toolbar);
  const other = await fresh(bookmarks.unfiledGuid, before.other);
  if (!toolbar.length && !other.length) return 0;

  const existing = await childFolder(bookmarks.toolbarGuid, folderName);
  const known = new Set<string>();
  if (existing) {
    collectUrls(await places().promiseBookmarksTree(existing), known);
  }
  let duplicates = 0;
  const keep = async (guids: string[]) => {
    if (!known.size) return guids;
    const kept: string[] = [];
    for (const guid of guids) {
      const node = await places().promiseBookmarksTree(guid);
      if (!node) continue;
      const r = await pruneKnown(node, known);
      duplicates += r.removed;
      if (!r.gone) kept.push(guid);
    }
    return kept;
  };
  const toolbarKept = await keep(toolbar);
  const otherKept = await keep(other);
  if (!toolbarKept.length && !otherKept.length) return duplicates;

  const folder = existing ??
    await folderUnder(bookmarks.toolbarGuid, folderName);
  if (toolbarKept.length) {
    await bookmarks.moveToFolder(toolbarKept, folder, bookmarks.DEFAULT_INDEX);
  }
  if (otherKept.length) {
    const sub = await folderUnder(folder, otherLabel);
    await bookmarks.moveToFolder(otherKept, sub, bookmarks.DEFAULT_INDEX);
  }
  return duplicates;
}

// ---- bookmarks toolbar visibility -------------------------------------------

const TOOLBAR_PREF = "browser.toolbars.bookmarks.visibility";

/**
 * Firefox shows the bookmarks toolbar when it imports onto it. Put back what
 * the user had ("never", "newtab" or "always").
 */
function restoreToolbarVisibility(before: string | null): void {
  if (before === null) return;
  try {
    if (Services.prefs.getStringPref(TOOLBAR_PREF, "") === before) return;
    const { CustomizableUI } = ChromeUtils.importESModule(
      "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs",
    ) as {
      CustomizableUI: {
        setToolbarVisibility(id: string, visible: string | boolean): void;
      };
    };
    CustomizableUI.setToolbarVisibility("PersonalToolbar", before);
    Services.prefs.setStringPref(TOOLBAR_PREF, before);
  } catch (error) {
    console.error("[TromeImport] Restoring the toolbar failed:", error);
  }
}

// ---- run --------------------------------------------------------------------

async function migrateProfile(
  migrator: MigratorLike,
  profile: SourceProfile,
  request: ImportRequest,
  label: string,
): Promise<TypeResult[]> {
  const reported = new Map<number, { ok: boolean; available: number | null }>();
  const wantsBookmarks = request.types.includes("bookmarks");
  const before = wantsBookmarks ? await snapshotRoots() : null;
  const toolbarBefore = wantsBookmarks
    ? Services.prefs.getStringPref(TOOLBAR_PREF, "newtab")
    : null;
  let gathering: Promise<number> | null = null;
  let bookmarksCount: number | null = null;
  try {
    await migrator.migrate(
      bitsFromTypes(request.types),
      false,
      profile,
      (type, success, _details, available) => {
        // MigratorBase reports `itemSuccess |= aSuccess`: 1 or 0.
        reported.set(type, {
          ok: Boolean(success),
          available: typeof available === "number" ? available : null,
        });
        if (type === TYPE_BITS.bookmarks && before) {
          // Gather now, before later steps run (a long history import) and
          // before anything else can land on the toolbar.
          bookmarksCount = backend.importedCount(COUNT_KEYS.bookmarks);
          gathering = gatherNewBookmarks(
            before,
            bookmarkFolderName(label, profile.name ?? profile.id),
            request.otherFolderLabel,
          ).catch((error) => {
            console.error("[TromeImport] Bookmark folder failed:", error);
            return 0;
          });
        }
      },
    );
  } catch (error) {
    console.error("[TromeImport] Migration failed:", error);
  }
  const duplicates = gathering ? await (gathering as Promise<number>) : 0;
  restoreToolbarVisibility(toolbarBefore);
  const running = await backend.isRunning(migrator);
  return request.types.map((type: ImportType): TypeResult => {
    const report = reported.get(TYPE_BITS[type]);
    let count = type === "bookmarks"
      ? bookmarksCount
      : backend.importedCount(COUNT_KEYS[type]);
    if (type === "bookmarks" && typeof count === "number") {
      count = Math.max(0, count - duplicates);
    }
    return judgeType(
      type,
      report?.ok === true,
      typeof count === "number" ? count : null,
      report?.available ?? null,
      running,
    );
  });
}

async function runJob(
  current: ImportJob & { acknowledged: boolean },
  plan: {
    request: ImportRequest;
    migrator: MigratorLike;
    profile: SourceProfile;
  }[],
): Promise<void> {
  for (const [index, { request, migrator, profile }] of plan.entries()) {
    const entry = current.entries[index];
    entry.phase = "running";
    try {
      entry.results = await migrateProfile(
        migrator,
        profile,
        request,
        BROWSER_LABELS[request.source],
      );
      entry.outcome = profileOutcome(entry.results);
    } catch (error) {
      console.error("[TromeImport] Import failed:", error);
      entry.outcome = "error";
    }
    entry.phase = "finished";
  }
  current.done = true;
  if (shouldMarkDone(current)) writeCardState("done");
}

export type StartReply =
  | { status: "started"; job: ImportJob }
  | { status: "busy" | "invalid"; job?: ImportJob | null };

/**
 * Start importing the checked profiles one after another. The job runs here
 * whatever happens to the page; pages follow it with `jobStatus`.
 */
export async function startImport(raw: unknown): Promise<StartReply> {
  if (busy() || csvBusy) return { status: "busy", job: publicJob() };
  const list = await currentListing();
  if (busy()) return { status: "busy", job: publicJob() };
  const check = checkStartRequest(raw, list.profiles);
  if (!check.ok) {
    console.warn(`[TromeImport] Refused request: ${check.reason}`);
    return { status: "invalid" };
  }
  const plan = [];
  for (const request of check.request.profiles) {
    const source = list.sources.get(request.source);
    const profile = source?.profiles.find((p) => p.id === request.profileId);
    if (!source || !profile) return { status: "invalid" };
    plan.push({ request, migrator: source.migrator, profile });
  }
  const current = {
    id: nextJobId++,
    done: false,
    acknowledged: false,
    entries: plan.map(({ request }) => ({
      source: request.source,
      profileId: request.profileId,
      phase: "waiting" as const,
      results: [],
    })),
  };
  job = current;
  void runJob(current, plan);
  return { status: "started", job: publicJob()! };
}

/** Resolves once the current job (if any) is finished. Tests. */
export async function whenJobDoneForTesting(): Promise<ImportJob | null> {
  while (busy()) await new Promise((resolve) => setTimeout(resolve, 20));
  return publicJob();
}

// ---- passwords from a CSV file ----------------------------------------------

/**
 * Import a password CSV the user exported from Chrome. The page only learns
 * how many logins were added, updated or rejected.
 */
export async function importPasswordsCsv(
  path: string,
): Promise<CsvImportReply> {
  if (csvBusy || busy()) return { status: "busy" };
  csvBusy = true;
  try {
    const { LoginCSVImport } = ChromeUtils.importESModule(
      "resource://gre/modules/LoginCSVImport.sys.mjs",
    ) as {
      LoginCSVImport: {
        importFromCSV(path: string): Promise<{ result?: unknown }[]>;
      };
    };
    const report = await LoginCSVImport.importFromCSV(path);
    const counts = summarizeCsvReport(report);
    if (counts.added + counts.modified > 0 && job?.done) {
      // The passwords that did not come across now have.
      writeCardState("done");
    }
    return { status: "done", ...counts };
  } catch (error) {
    console.error("[TromeImport] CSV import failed:", error);
    return { status: "error" };
  } finally {
    csvBusy = false;
  }
}
