// SPDX-License-Identifier: MPL-2.0

/**
 * Pure logic of the Home "bring your data over" card and sheet: reading the
 * browser's replies, what starts checked, and the sheet's state machine
 * (pick → running → done). The run itself lives in the browser; the sheet
 * follows it. The browser checks every request again; nothing here is
 * trusted for safety.
 */

import type {
  CsvImportResult,
  ImportCardState,
  ImportJob,
  ImportJobEntry,
  ImportOutcome,
  ImportProfile,
  ImportSheetAction,
  ImportSheetState,
  ImportStartReply,
  ImportStatus,
  ImportType,
  ImportTypeResult,
} from "./types.ts";

/** Sheet order. */
export const IMPORT_TYPES: readonly ImportType[] = [
  "bookmarks",
  "passwords",
  "history",
  "formdata",
  "payments",
  "extensions",
];

/** On unless the user turns them off; payments and extensions start off. */
export const DEFAULT_ON: ReadonlySet<ImportType> = new Set<ImportType>([
  "bookmarks",
  "passwords",
  "history",
  "formdata",
]);

/** Profiles checked by default only when there are this many or fewer. */
export const AUTO_SELECT_LIMIT = 3;

const CARD_STATES: readonly ImportCardState[] = ["", "done", "dismissed"];
const OUTCOMES: readonly (ImportOutcome | "error")[] = [
  "ok",
  "partial",
  "failed",
  "close-browser",
  "error",
];
const PHASES: readonly ImportJobEntry["phase"][] = [
  "waiting",
  "running",
  "finished",
];

function isImportType(value: unknown): value is ImportType {
  return typeof value === "string" &&
    (IMPORT_TYPES as readonly string[]).includes(value);
}

function parseJSON(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string" || raw === "") return null;
  try {
    const data = JSON.parse(raw);
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? value as Record<string, unknown>
    : null;
}

function parseProfile(value: unknown): ImportProfile | null {
  const p = record(value);
  if (
    !p || typeof p.source !== "string" || typeof p.profileId !== "string" ||
    typeof p.browser !== "string" || !Array.isArray(p.types)
  ) {
    return null;
  }
  const types = IMPORT_TYPES.filter((t) => (p.types as unknown[]).includes(t));
  if (types.length === 0) return null;
  return {
    source: p.source,
    profileId: p.profileId,
    browser: p.browser,
    profile: typeof p.profile === "string" ? p.profile : p.profileId,
    types,
    running: p.running === true,
  };
}

function parseResult(value: unknown): ImportTypeResult | null {
  const r = record(value);
  if (!r || !isImportType(r.type)) return null;
  const count = typeof r.count === "number" && Number.isFinite(r.count) &&
      r.count >= 0
    ? Math.floor(r.count)
    : null;
  const result: ImportTypeResult = { type: r.type, ok: r.ok === true, count };
  if (r.reason === "locked" || r.reason === "undecryptable") {
    result.reason = r.reason;
  }
  return result;
}

function parseEntry(value: unknown): ImportJobEntry | null {
  const e = record(value);
  if (
    !e || typeof e.source !== "string" || typeof e.profileId !== "string" ||
    !PHASES.includes(e.phase as ImportJobEntry["phase"])
  ) {
    return null;
  }
  const entry: ImportJobEntry = {
    source: e.source,
    profileId: e.profileId,
    phase: e.phase as ImportJobEntry["phase"],
    results: Array.isArray(e.results)
      ? e.results.map(parseResult).filter((r): r is ImportTypeResult => !!r)
      : [],
  };
  if (OUTCOMES.includes(e.outcome as ImportOutcome)) {
    entry.outcome = e.outcome as ImportOutcome;
  }
  return entry;
}

export function parseJob(value: unknown): ImportJob | null {
  const j = record(value);
  if (!j || typeof j.id !== "number" || !Array.isArray(j.entries)) return null;
  return {
    id: j.id,
    done: j.done === true,
    entries: j.entries.map(parseEntry).filter((e): e is ImportJobEntry => !!e),
  };
}

/** The browser's `NRImportStatus` reply; `null` when it is unusable. */
export function parseImportStatus(raw: unknown): ImportStatus | null {
  const data = parseJSON(raw);
  if (!data) return null;
  const state = CARD_STATES.includes(data.state as ImportCardState)
    ? data.state as ImportCardState
    : "";
  const profiles = Array.isArray(data.profiles)
    ? data.profiles.map(parseProfile).filter((p): p is ImportProfile => !!p)
    : [];
  return { state, busy: data.busy === true, profiles, job: parseJob(data.job) };
}

/** `NRImportStart` reply. */
export function parseStartReply(raw: unknown): ImportStartReply | null {
  const data = parseJSON(raw);
  if (!data) return null;
  const status = data.status;
  if (status !== "started" && status !== "busy" && status !== "invalid") {
    return null;
  }
  return { status, job: parseJob(data.job) };
}

/** `NRImportJob` reply: the job, or null. */
export function parseJobReply(raw: unknown): ImportJob | null {
  return parseJob(parseJSON(raw)?.job);
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : 0;
}

/** `NRImportPasswordsCsv` reply. */
export function parseCsvReply(raw: unknown): CsvImportResult | null {
  const data = parseJSON(raw);
  const status = data?.status;
  if (
    status !== "done" && status !== "cancelled" && status !== "error" &&
    status !== "busy"
  ) {
    return null;
  }
  return {
    status,
    added: count(data!.added),
    modified: count(data!.modified),
    failed: count(data!.failed),
  };
}

export function profileKey(p: Pick<ImportProfile, "source" | "profileId">) {
  return JSON.stringify([p.source, p.profileId]);
}

/** Whether the Home card shows: something to import, not done or hidden. */
export function shouldShowCard(status: ImportStatus | null): boolean {
  return !!status && status.state === "" && status.profiles.length > 0;
}

/** "Chrome" when every profile is from one browser, else null. */
export function singleBrowser(profiles: readonly ImportProfile[]) {
  const names = new Set(profiles.map((p) => p.browser));
  return names.size === 1 ? [...names][0] : null;
}

/** Types offered by at least one profile, in sheet order. */
export function offeredTypes(profiles: readonly ImportProfile[]): ImportType[] {
  return IMPORT_TYPES.filter((t) => profiles.some((p) => p.types.includes(t)));
}

export function defaultSelection(profiles: readonly ImportProfile[]): string[] {
  return profiles.length <= AUTO_SELECT_LIMIT ? profiles.map(profileKey) : [];
}

function phaseOf(job: ImportJob | null): ImportSheetState["phase"] {
  if (!job) return "pick";
  return job.done ? "done" : "running";
}

/** The sheet as it opens: a run in progress (or unseen) wins over picking. */
export function initialSheet(
  profiles: readonly ImportProfile[],
  job: ImportJob | null = null,
): ImportSheetState {
  return {
    phase: phaseOf(job),
    profiles: [...profiles],
    selected: defaultSelection(profiles),
    types: offeredTypes(profiles).filter((t) => DEFAULT_ON.has(t)),
    job,
    refused: null,
    csv: { phase: "idle" },
  };
}

/** The checked profiles, in list order. */
export function selectedProfiles(state: ImportSheetState): ImportProfile[] {
  const keys = new Set(state.selected);
  return state.profiles.filter((p) => keys.has(profileKey(p)));
}

/** Types to ask for one profile: chosen and offered by it. */
export function typesFor(
  profile: ImportProfile,
  chosen: readonly ImportType[],
): ImportType[] {
  return IMPORT_TYPES.filter((t) =>
    chosen.includes(t) && profile.types.includes(t)
  );
}

/** Whether "Import" can start: some checked profile has a chosen type. */
export function canStart(state: ImportSheetState): boolean {
  return state.phase === "pick" &&
    selectedProfiles(state).some((p) => typesFor(p, state.types).length > 0);
}

/** What to send to `NRImportStart`. */
export function startRequest(state: ImportSheetState, otherLabel: string) {
  return {
    profiles: selectedProfiles(state)
      .filter((p) => typesFor(p, state.types).length > 0)
      .map(({ source, profileId }) => ({ source, profileId })),
    types: [...state.types],
    otherFolderLabel: otherLabel,
  };
}

/** The listed profile of a job entry, if it is still listed. */
export function profileOf(
  state: ImportSheetState,
  entry: Pick<ImportJobEntry, "source" | "profileId">,
): ImportProfile | null {
  const key = profileKey(entry);
  return state.profiles.find((p) => profileKey(p) === key) ?? null;
}

function results(job: ImportJob | null): ImportTypeResult[] {
  return job?.entries.flatMap((e) => e.results) ?? [];
}

/** A finished run that brought anything over. */
export function anyImported(job: ImportJob | null): boolean {
  return results(job).some((r) => r.ok);
}

/** Some profile's passwords did not come across. */
export function passwordsMissing(job: ImportJob | null): boolean {
  return results(job).some((r) => r.type === "passwords" && !r.ok);
}

/** Passwords Firefox could not decrypt: offer the CSV route. */
export function passwordsUndecryptable(job: ImportJob | null): boolean {
  return results(job).some((r) =>
    r.type === "passwords" && r.reason === "undecryptable"
  );
}

/** The Home card can go: something came over and passwords did too. */
export function cardFinished(
  job: ImportJob | null,
  csv: ImportSheetState["csv"],
): boolean {
  const csvOk = csv.phase === "finished" &&
    csv.result.added + csv.result.modified > 0;
  return !!job?.done && anyImported(job) &&
    (!passwordsMissing(job) || csvOk);
}

function failedKeys(job: ImportJob | null): string[] {
  return (job?.entries ?? [])
    .filter((e) => e.phase === "finished" && e.outcome !== "ok")
    .map(profileKey);
}

export function hasFailures(state: ImportSheetState): boolean {
  return state.phase === "done" && failedKeys(state.job).length > 0;
}

function toggle<T>(list: readonly T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

export function importSheetReducer(
  state: ImportSheetState,
  action: ImportSheetAction,
): ImportSheetState {
  switch (action.kind) {
    case "toggleProfile":
      if (state.phase !== "pick") return state;
      if (!state.profiles.some((p) => profileKey(p) === action.key)) {
        return state;
      }
      return {
        ...state,
        selected: toggle(state.selected, action.key),
        refused: null,
      };
    case "selectAll":
      if (state.phase !== "pick") return state;
      return {
        ...state,
        selected: action.on ? state.profiles.map(profileKey) : [],
        refused: null,
      };
    case "toggleType":
      if (state.phase !== "pick") return state;
      return {
        ...state,
        types: IMPORT_TYPES.filter((t) =>
          t === action.type ? !state.types.includes(t) : state.types.includes(t)
        ),
        refused: null,
      };
    case "started": {
      if (state.phase !== "pick") return state;
      const reply = action.reply;
      if (reply?.status === "started" && reply.job) {
        return {
          ...state,
          phase: phaseOf(reply.job),
          job: reply.job,
          refused: null,
          csv: { phase: "idle" },
        };
      }
      if (reply?.status === "busy" && reply.job && !reply.job.done) {
        // Another page started a run: follow that one.
        return { ...state, phase: "running", job: reply.job, refused: null };
      }
      return {
        ...state,
        refused: reply?.status === "busy" ? "busy" : "invalid",
      };
    }
    case "job":
      if (state.phase === "pick" || !action.job) return state;
      if (state.job && action.job.id !== state.job.id) return state;
      return { ...state, job: action.job, phase: phaseOf(action.job) };
    case "retryFailed": {
      if (state.phase !== "done") return state;
      const failed = failedKeys(state.job).filter((key) =>
        state.profiles.some((p) => profileKey(p) === key)
      );
      if (!failed.length) return state;
      return { ...state, phase: "pick", selected: failed, job: null };
    }
    case "csvStarted":
      if (state.phase !== "done" || state.csv.phase === "running") return state;
      return { ...state, csv: { phase: "running" } };
    case "csvFinished":
      if (state.csv.phase !== "running") return state;
      return {
        ...state,
        csv: {
          phase: "finished",
          result: action.result ??
            { status: "error", added: 0, modified: 0, failed: 0 },
        },
      };
  }
}
