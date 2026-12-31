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

export type RequestCheck =
  | { ok: true; request: ImportRequest }
  | { ok: false; reason: string };

const MAX_LABEL = 60;
const DEFAULT_OTHER_LABEL = "Other bookmarks";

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
 * Check a run request from the page against what the migrators returned:
 * only a known browser, only one of its listed profiles, only allowed types
 * that profile offers.
 */
export function checkImportRequest(
  raw: unknown,
  listed: readonly ImportProfile[],
): RequestCheck {
  if (!raw || typeof raw !== "object") {
    return { ok: false, reason: "malformed" };
  }
  const data = raw as Record<string, unknown>;
  if (!isSupportedBrowser(data.source)) {
    return { ok: false, reason: "unknown-source" };
  }
  if (typeof data.profileId !== "string") {
    return { ok: false, reason: "unknown-profile" };
  }
  const profile = listed.find((p) =>
    p.source === data.source && p.profileId === data.profileId
  );
  if (!profile) return { ok: false, reason: "unknown-profile" };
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
  const types = IMPORT_TYPES.filter((type) =>
    asked.has(type) && profile.types.includes(type)
  );
  if (types.length === 0) return { ok: false, reason: "no-types" };
  return {
    ok: true,
    request: {
      source: profile.source,
      profileId: profile.profileId,
      types,
      otherFolderLabel: cleanLabel(data.otherFolderLabel, MAX_LABEL) ||
        DEFAULT_OTHER_LABEL,
    },
  };
}

const MAX_FOLDER = 80;

/** "Chrome — Công việc": one bookmarks folder per imported profile. */
export function bookmarkFolderName(browser: string, profile: string): string {
  const b = cleanLabel(browser, 40) || "Chrome";
  const p = cleanLabel(profile, MAX_FOLDER);
  if (!p || p === b) return b;
  return [...`${b} — ${p}`].slice(0, MAX_FOLDER).join("");
}

/** What happened to one data type of one profile. */
export type TypeResult = {
  type: ImportType;
  ok: boolean;
  /** Items added, when Firefox counted them. */
  count: number | null;
};

export type ProfileOutcome = "ok" | "partial" | "failed" | "close-browser";

/**
 * One profile's verdict. A failure while the source browser is open is most
 * likely its locked files, so the page says "close it and try again".
 */
export function profileOutcome(
  results: readonly TypeResult[],
  running: boolean,
): ProfileOutcome {
  const failed = results.filter((r) => !r.ok).length;
  if (results.length === 0) return "failed";
  if (failed === 0) return "ok";
  if (running) return "close-browser";
  return failed === results.length ? "failed" : "partial";
}

/** Reply to a run request. */
export type ImportRunReply = {
  status: "done" | "busy" | "invalid" | "error";
  outcome?: ProfileOutcome;
  results?: TypeResult[];
};
