/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The privileged half of "bring your data over" on Trome Home. Firefox's own
 * migrators (MigrationUtils, ChromeProfileMigrator and its Edge/Brave/Opera/
 * Vivaldi siblings) do the reading and writing; this module only
 *
 * - lists the profiles of the supported browsers, once per session and only
 *   when the page asks (the Home card asks only while it is not done or
 *   dismissed),
 * - runs one profile at a time with the types the page checked, after
 *   NRStartPageImport.ts validated them against that list,
 * - moves the profile's new bookmarks into a folder named after it so that
 *   several profiles never mix,
 * - answers with names, counts and statuses only, never the data itself.
 */

import {
  bitsFromTypes,
  bookmarkFolderName,
  BROWSER_LABELS,
  CARD_STATE_PREF,
  type CardState,
  checkImportRequest,
  COUNT_KEYS,
  type ImportProfile,
  type ImportRequest,
  type ImportRunReply,
  type ImportType,
  isCardState,
  isSupportedBrowser,
  profileOutcome,
  TYPE_BITS,
  type TypeResult,
  typesFromBits,
} from "./NRStartPageImport.ts";

export type SourceProfile = { id: string; name: string };

/** The part of a Firefox `MigratorBase` this module uses. */
export interface MigratorLike {
  getSourceProfiles(): Promise<SourceProfile[] | null> | SourceProfile[] | null;
  getMigrateData(profile: SourceProfile): Promise<number>;
  migrate(
    items: number,
    startup: boolean,
    profile: SourceProfile,
    progress: (type: number, success: boolean | number) => void,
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
};

type Listing = {
  profiles: ImportProfile[];
  sources: Map<string, { migrator: MigratorLike; profiles: SourceProfile[] }>;
};

let backend: ImportBackend = firefoxBackend;
let listing: Promise<Listing> | null = null;
let busy = false;

/** Tests: use stub migrators (or Firefox's again with `null`). */
export function setImportBackendForTesting(next: ImportBackend | null): void {
  backend = next ?? firefoxBackend;
  listing = null;
  busy = false;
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

/** Profiles are read once per session; open/closed is read on every call. */
function currentListing(): Promise<Listing> {
  if (!listing) {
    listing = probe().catch((error) => {
      console.error("[TromeImport] Listing failed:", error);
      return { profiles: [], sources: new Map() };
    });
  }
  return listing;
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

export type ImportStatusReply = {
  state: CardState;
  busy: boolean;
  profiles: ImportProfile[];
};

/**
 * What the Home card needs. Without `force`, a done or dismissed card costs
 * one pref read and never wakes the migrators.
 */
export async function importStatus(force: boolean): Promise<ImportStatusReply> {
  const state = readCardState();
  if (state !== "" && !force) return { state, busy, profiles: [] };
  const list = await currentListing();
  return { state, busy, profiles: await withRunning(list) };
}

// ---- bookmarks: one folder per profile ------------------------------------

type PlacesModule = {
  PlacesUtils: {
    promiseDBConnection(): Promise<{
      executeCached(
        sql: string,
        params: Record<string, string>,
      ): Promise<{ getResultByName(name: string): unknown }[]>;
    }>;
    bookmarks: {
      toolbarGuid: string;
      unfiledGuid: string;
      TYPE_FOLDER: number;
      DEFAULT_INDEX: number;
      insert(info: Record<string, unknown>): Promise<{ guid: string }>;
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
 * Returns the new folder's guid, or null when nothing was added.
 */
export async function gatherNewBookmarks(
  before: RootSnapshot,
  folderName: string,
  otherLabel: string,
): Promise<string | null> {
  const bookmarks = places().bookmarks;
  const fresh = async (root: string, seen: Set<string>) =>
    (await childGuids(root)).filter((guid) => !seen.has(guid));
  const toolbar = await fresh(bookmarks.toolbarGuid, before.toolbar);
  const other = await fresh(bookmarks.unfiledGuid, before.other);
  if (!toolbar.length && !other.length) return null;
  const folder = await bookmarks.insert({
    parentGuid: bookmarks.toolbarGuid,
    type: bookmarks.TYPE_FOLDER,
    title: folderName,
  });
  if (toolbar.length) {
    await bookmarks.moveToFolder(toolbar, folder.guid, bookmarks.DEFAULT_INDEX);
  }
  if (other.length) {
    const sub = await bookmarks.insert({
      parentGuid: folder.guid,
      type: bookmarks.TYPE_FOLDER,
      title: otherLabel,
    });
    await bookmarks.moveToFolder(other, sub.guid, bookmarks.DEFAULT_INDEX);
  }
  return folder.guid;
}

// ---- run --------------------------------------------------------------------

async function migrateProfile(
  migrator: MigratorLike,
  profile: SourceProfile,
  request: ImportRequest,
  label: string,
): Promise<TypeResult[]> {
  const reported = new Map<number, boolean>();
  const wantsBookmarks = request.types.includes("bookmarks");
  const before = wantsBookmarks ? await snapshotRoots() : null;
  try {
    await migrator.migrate(
      bitsFromTypes(request.types),
      false,
      profile,
      // MigratorBase reports `itemSuccess |= aSuccess`: 1 or 0, not a boolean.
      (type, success) => reported.set(type, Boolean(success)),
    );
  } catch (error) {
    console.error("[TromeImport] Migration failed:", error);
  }
  const results = request.types.map((type: ImportType): TypeResult => {
    const ok = reported.get(TYPE_BITS[type]) === true;
    const count = ok ? backend.importedCount(COUNT_KEYS[type]) : null;
    return { type, ok, count: typeof count === "number" ? count : null };
  });
  if (before) {
    try {
      await gatherNewBookmarks(
        before,
        bookmarkFolderName(label, profile.name ?? profile.id),
        request.otherFolderLabel,
      );
    } catch (error) {
      console.error("[TromeImport] Bookmark folder failed:", error);
    }
  }
  return results;
}

/** Import one profile. One import at a time across all windows. */
export async function runImport(raw: unknown): Promise<ImportRunReply> {
  if (busy) return { status: "busy" };
  busy = true;
  try {
    const list = await currentListing();
    const check = checkImportRequest(raw, list.profiles);
    if (!check.ok) {
      console.warn(`[TromeImport] Refused request: ${check.reason}`);
      return { status: "invalid" };
    }
    const { request } = check;
    const source = list.sources.get(request.source);
    const profile = source?.profiles.find((p) => p.id === request.profileId);
    if (!source || !profile) return { status: "invalid" };
    const results = await migrateProfile(
      source.migrator,
      profile,
      request,
      BROWSER_LABELS[request.source],
    );
    const running = await backend.isRunning(source.migrator);
    return {
      status: "done",
      outcome: profileOutcome(results, running),
      results,
    };
  } catch (error) {
    console.error("[TromeImport] Import failed:", error);
    return { status: "error" };
  } finally {
    busy = false;
  }
}
