// SPDX-License-Identifier: MPL-2.0

/**
 * Pure rules for "bring your data over from Chrome" on Trome Home: which
 * browsers and data types the start page may ask for, how a request from the
 * page is checked, how bookmark folders are named and how one profile's result
 * is summed up. The privileged half lives in NRStartPageImport.sys.mts.
 *
 * Nothing in here ever carries passwords or other imported data: the page
 * only gets names, types, counts and statuses.
 */

/** Data types the page may ask for, in the order the sheet lists them. */
export const IMPORT_TYPES = [
  "bookmarks",
  "passwords",
  "history",
  "formdata",
  "payments",
  "extensions",
] as const;

export type ImportType = typeof IMPORT_TYPES[number];

/** `MigrationUtils.resourceTypes` bits (Firefox 162). */
export const TYPE_BITS: Readonly<Record<ImportType, number>> = {
  history: 0x0004,
  formdata: 0x0008,
  passwords: 0x0010,
  bookmarks: 0x0020,
  payments: 0x0100,
  extensions: 0x0200,
};

/** `MigrationUtils._importQuantities` key of each type. */
export const COUNT_KEYS: Readonly<Record<ImportType, string>> = {
  bookmarks: "bookmarks",
  passwords: "logins",
  history: "history",
  formdata: "formdata",
  payments: "cards",
  extensions: "extensions",
};

/**
 * Chromium-family migrators Trome offers, with the name shown to the user.
 * Anything else (Firefox, Safari, files, legacy Edge) is never touched.
 */
export const BROWSER_LABELS: Readonly<Record<string, string>> = {
  "chrome": "Chrome",
  "chrome-beta": "Chrome Beta",
  "chrome-dev": "Chrome Dev",
  "canary": "Chrome Canary",
  "chromium": "Chromium",
  "chromium-edge": "Edge",
  "chromium-edge-beta": "Edge Beta",
  "brave": "Brave",
  "opera": "Opera",
  "opera-gx": "Opera GX",
  "vivaldi": "Vivaldi",
  "chromium-360se": "360 Secure Browser",
};

export function isSupportedBrowser(key: unknown): key is string {
  return typeof key === "string" &&
    Object.prototype.hasOwnProperty.call(BROWSER_LABELS, key);
}

/** Types present in a `getMigrateData` bit field, in sheet order. */
export function typesFromBits(bits: number): ImportType[] {
  return IMPORT_TYPES.filter((type) => (bits & TYPE_BITS[type]) !== 0);
}

export function bitsFromTypes(types: readonly ImportType[]): number {
  return types.reduce((bits, type) => bits | TYPE_BITS[type], 0);
}

/** Home card state, `trome.home.importCard.state`. */
export const CARD_STATE_PREF = "trome.home.importCard.state";
export const CARD_STATES = ["", "done", "dismissed"] as const;
export type CardState = typeof CARD_STATES[number];

export function isCardState(value: unknown): value is CardState {
  return typeof value === "string" &&
    (CARD_STATES as readonly string[]).includes(value);
}

/** One profile of one browser, as listed to the page. */
export type ImportProfile = {
  source: string;
  profileId: string;
  browser: string;
  profile: string;
  types: ImportType[];
  /** The browser looks open (its profile lock is held). */
  running: boolean;
};

/** A checked request to import one profile. */
export type ImportRequest = {
  source: string;
  profileId: string;
  types: ImportType[];
  /** Name for the "Other bookmarks" subfolder, already cleaned. */
  otherFolderLabel: string;
};

/** A checked request to import several profiles, one after another. */
export type StartRequest = {
  profiles: ImportRequest[];
};

export type RequestCheck =
  | { ok: true; request: StartRequest }
  | { ok: false; reason: string };

const MAX_LABEL = 60;
const DEFAULT_OTHER_LABEL = "Other bookmarks";
/** More than any real machine has; bounds the work one request can ask for. */
export const MAX_PROFILES_PER_RUN = 20;

/** Printable text only, trimmed and cut to `max` characters. */
export function cleanLabel(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  // deno-lint-ignore no-control-regex
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return [...text].slice(0, max).join("").trim();
}

/**
 * Check a start request from the page against what the migrators returned:
 * only known browsers, only their listed profiles (each once), only allowed
 * types; each profile gets the chosen types it offers.
 *
 * `{ profiles: [{ source, profileId }], types, otherFolderLabel }`
 */
export function checkStartRequest(
  raw: unknown,
  listed: readonly ImportProfile[],
): RequestCheck {
  if (!raw || typeof raw !== "object") {
    return { ok: false, reason: "malformed" };
  }
  const data = raw as Record<string, unknown>;
  if (!Array.isArray(data.types)) return { ok: false, reason: "no-types" };
  const asked = new Set<string>();
  for (const type of data.types) {
    if (
      typeof type !== "string" ||
      !(IMPORT_TYPES as readonly string[]).includes(type)
    ) {
      return { ok: false, reason: "unknown-type" };
    }
    asked.add(type);
  }
  if (
    !Array.isArray(data.profiles) || data.profiles.length === 0 ||
    data.profiles.length > MAX_PROFILES_PER_RUN
  ) {
    return { ok: false, reason: "no-profiles" };
  }
  const otherFolderLabel = cleanLabel(data.otherFolderLabel, MAX_LABEL) ||
    DEFAULT_OTHER_LABEL;
  const profiles: ImportRequest[] = [];
  const seen = new Set<ImportProfile>();
  for (const entry of data.profiles) {
    const e = (entry && typeof entry === "object" ? entry : {}) as Record<
      string,
      unknown
    >;
    if (!isSupportedBrowser(e.source)) {
      return { ok: false, reason: "unknown-source" };
    }
    const profile = listed.find((p) =>
      p.source === e.source && p.profileId === e.profileId
    );
    if (!profile || seen.has(profile)) {
      return { ok: false, reason: "unknown-profile" };
    }
    seen.add(profile);
    const types = IMPORT_TYPES.filter((type) =>
      asked.has(type) && profile.types.includes(type)
    );
    if (types.length) {
      profiles.push({
        source: profile.source,
        profileId: profile.profileId,
        types,
        otherFolderLabel,
      });
    }
  }
  if (profiles.length === 0) return { ok: false, reason: "no-types" };
  return { ok: true, request: { profiles } };
}

const MAX_FOLDER = 80;

/** "Chrome — Công việc": one bookmarks folder per imported profile. */
export function bookmarkFolderName(browser: string, profile: string): string {
  const b = cleanLabel(browser, 40) || "Chrome";
  const p = cleanLabel(profile, MAX_FOLDER);
  if (!p || p === b) return b;
  return [...`${b} — ${p}`].slice(0, MAX_FOLDER).join("");
}

/** Why a type failed, when it is known. */
export type FailReason =
  /** The source browser is open and holds the file this type reads. */
  | "locked"
  /** Rows were there but none could be decrypted (Chrome's newer encryption). */
  | "undecryptable";

/** What happened to one data type of one profile. */
export type TypeResult = {
  type: ImportType;
  ok: boolean;
  /** Items added, when Firefox counted them. */
  count: number | null;
  reason?: FailReason;
};

/** Types read from SQLite files that the running browser keeps locked. */
export const LOCKABLE_TYPES: ReadonlySet<ImportType> = new Set<ImportType>([
  "history",
  "passwords",
  "formdata",
  "payments",
]);

/** Types whose values Chrome encrypts. */
const ENCRYPTED_TYPES: ReadonlySet<ImportType> = new Set<ImportType>([
  "passwords",
  "payments",
]);

/**
 * Judge one type from what Firefox reported: `success` from the progress
 * callback, `count` from MigrationUtils, `available` (4th callback argument)
 * when the migrator knew how many rows there were.
 */
export function judgeType(
  type: ImportType,
  success: boolean,
  count: number | null,
  available: number | null,
  running: boolean,
): TypeResult {
  if (!success) {
    return running && LOCKABLE_TYPES.has(type)
      ? { type, ok: false, count: null, reason: "locked" }
      : { type, ok: false, count: null };
  }
  // MigratorBase calls an import a success even when every password failed
  // to decrypt; nothing added out of some available means it did not work.
  if (
    ENCRYPTED_TYPES.has(type) && count === 0 && available !== null &&
    available > 0
  ) {
    return { type, ok: false, count: 0, reason: "undecryptable" };
  }
  return { type, ok: true, count };
}

export type ProfileOutcome = "ok" | "partial" | "failed" | "close-browser";

/**
 * One profile's verdict. Only a failure of a type the open browser locks
 * says "close it and try again".
 */
export function profileOutcome(results: readonly TypeResult[]): ProfileOutcome {
  const failed = results.filter((r) => !r.ok);
  if (results.length === 0) return "failed";
  if (failed.length === 0) return "ok";
  if (failed.some((r) => r.reason === "locked")) return "close-browser";
  return failed.length === results.length ? "failed" : "partial";
}

/** One profile of a run, as the page sees it. */
export type JobEntry = {
  source: string;
  profileId: string;
  phase: "waiting" | "running" | "finished";
  outcome?: ProfileOutcome | "error";
  results: TypeResult[];
};

/** The current (or last) run, kept in the parent for the session. */
export type ImportJob = {
  id: number;
  done: boolean;
  entries: JobEntry[];
};

/**
 * The Home card is finished once a run brought something over and no
 * profile is left with passwords that did not come across.
 */
export function shouldMarkDone(job: ImportJob): boolean {
  if (!job.done) return false;
  const results = job.entries.flatMap((e) => e.results);
  return results.some((r) => r.ok) &&
    !results.some((r) => r.type === "passwords" && !r.ok);
}

/** Summary of a CSV password import; counts only. */
export type CsvImportReply = {
  status: "done" | "cancelled" | "error" | "busy";
  added?: number;
  modified?: number;
  failed?: number;
};

/** Count rows of a `LoginCSVImport.importFromCSV` report. */
export function summarizeCsvReport(
  report: readonly { result?: unknown }[],
): Required<Pick<CsvImportReply, "added" | "modified" | "failed">> {
  let added = 0, modified = 0, failed = 0;
  for (const row of report) {
    const result = String(row?.result ?? "");
    if (result === "added") added++;
    else if (result === "modified") modified++;
    else if (result.startsWith("error")) failed++;
  }
  return { added, modified, failed };
}
