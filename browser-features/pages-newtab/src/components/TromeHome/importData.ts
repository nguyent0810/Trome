// SPDX-License-Identifier: MPL-2.0

/**
 * Pure logic of the Home "bring your data over" card and sheet: reading the
 * browser's replies, what starts checked, and the sheet's state machine
 * (pick → running → done). The browser checks every request again; nothing
 * here is trusted for safety.
 */

import type {
  ImportCardState,
  ImportOutcome,
  ImportProfile,
  ImportRunReply,
  ImportSheetAction,
  ImportSheetState,
  ImportStatus,
  ImportType,
  ImportTypeResult,
  ProfileRun,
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
const OUTCOMES: readonly ImportOutcome[] = [
  "ok",
  "partial",
  "failed",
  "close-browser",
];

export const NO_IMPORT: ImportStatus = { state: "", busy: false, profiles: [] };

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

function parseProfile(value: unknown): ImportProfile | null {
  if (!value || typeof value !== "object") return null;
  const p = value as Record<string, unknown>;
  if (
    typeof p.source !== "string" || typeof p.profileId !== "string" ||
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
  return { state, busy: data.busy === true, profiles };
}

function parseResult(value: unknown): ImportTypeResult | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  if (!isImportType(r.type)) return null;
  const count = typeof r.count === "number" && Number.isFinite(r.count) &&
      r.count >= 0
    ? Math.floor(r.count)
    : null;
  return { type: r.type, ok: r.ok === true, count };
}

/** The browser's `NRImportRun` reply; `null` when it is unusable. */
export function parseRunReply(raw: unknown): ImportRunReply | null {
  const data = parseJSON(raw);
  if (!data) return null;
  const status = data.status;
  if (
    status !== "done" && status !== "busy" && status !== "invalid" &&
    status !== "error"
  ) {
    return null;
  }
  const reply: ImportRunReply = { status };
  if (OUTCOMES.includes(data.outcome as ImportOutcome)) {
    reply.outcome = data.outcome as ImportOutcome;
  }
  if (Array.isArray(data.results)) {
    reply.results = data.results.map(parseResult).filter(
      (r): r is ImportTypeResult => !!r,
    );
  }
  return reply;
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

export function initialSheet(
  profiles: readonly ImportProfile[],
): ImportSheetState {
  return {
    phase: "pick",
    profiles: [...profiles],
    selected: defaultSelection(profiles),
    types: offeredTypes(profiles).filter((t) => DEFAULT_ON.has(t)),
    runs: {},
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

/** A finished run that brought anything over. */
export function anyImported(state: ImportSheetState): boolean {
  return Object.values(state.runs).some((run) =>
    run.phase === "finished" && run.results.some((r) => r.ok)
  );
}

function failedKeys(state: ImportSheetState): string[] {
  return Object.entries(state.runs)
    .filter(([, run]) => run.phase === "finished" && run.outcome !== "ok")
    .map(([key]) => key);
}

export function hasFailures(state: ImportSheetState): boolean {
  return failedKeys(state).length > 0;
}

function finishedRun(reply: ImportRunReply | null): ProfileRun {
  if (!reply || reply.status === "invalid" || reply.status === "error") {
    return { phase: "finished", outcome: "error", results: [] };
  }
  if (reply.status === "busy") {
    return { phase: "finished", outcome: "busy", results: [] };
  }
  return {
    phase: "finished",
    outcome: reply.outcome ?? "failed",
    results: reply.results ?? [],
  };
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
      return { ...state, selected: toggle(state.selected, action.key) };
    case "selectAll":
      if (state.phase !== "pick") return state;
      return {
        ...state,
        selected: action.on ? state.profiles.map(profileKey) : [],
      };
    case "toggleType":
      if (state.phase !== "pick") return state;
      return {
        ...state,
        types: IMPORT_TYPES.filter((t) =>
          t === action.type ? !state.types.includes(t) : state.types.includes(t)
        ),
      };
    case "start": {
      if (!canStart(state)) return state;
      const runs: Record<string, ProfileRun> = {};
      for (const p of selectedProfiles(state)) {
        if (typesFor(p, state.types).length) {
          runs[profileKey(p)] = { phase: "waiting" };
        }
      }
      return { ...state, phase: "running", runs };
    }
    case "profileStarted":
      if (state.phase !== "running" || !state.runs[action.key]) return state;
      return {
        ...state,
        runs: { ...state.runs, [action.key]: { phase: "running" } },
      };
    case "profileFinished":
      if (state.phase !== "running" || !state.runs[action.key]) return state;
      return {
        ...state,
        runs: { ...state.runs, [action.key]: finishedRun(action.reply) },
      };
    case "finish":
      if (state.phase !== "running") return state;
      return { ...state, phase: "done" };
    case "retryFailed": {
      if (state.phase !== "done") return state;
      const failed = failedKeys(state);
      if (!failed.length) return state;
      const runs = { ...state.runs };
      for (const key of failed) delete runs[key];
      return { ...state, phase: "pick", selected: failed, runs };
    }
  }
}
