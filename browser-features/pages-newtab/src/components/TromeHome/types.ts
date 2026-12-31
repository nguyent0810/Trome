import type { ReactNode } from "react";

export interface HomeHeaderProps {
  /** Rendered in the slot right under the date (e.g. the lunar date). */
  children?: ReactNode;
}

/** One tab of the browser window, as the "Continue" card reads it. */
export type TabSnapshot = {
  /** Stable for the page's lifetime; used to switch back to the tab. */
  key: string;
  title: string;
  url: string;
  /** Local icon (data:/chrome:), "" for a letter. */
  icon: string;
  /** ms since epoch; may be Infinity for the selected tab. */
  lastAccessed: number;
  groupId: string | null;
  pinned: boolean;
  selected: boolean;
};

export type TabGroupSnapshot = {
  id: string;
  label: string;
  /** Firefox tab group colour name ("blue", "green"...). */
  color: string;
};

export type BrowserSnapshot = {
  tabs: TabSnapshot[];
  groups: TabGroupSnapshot[];
};

/** One row of the "Continue" card. */
export type ContinueItem =
  | {
    kind: "group";
    id: string;
    label: string;
    color: string;
    tabCount: number;
    lastAccessed: number;
    /** The group's most recent tab, selected when the row is clicked. */
    focusKey: string;
  }
  | {
    kind: "tab";
    key: string;
    title: string;
    url: string;
    icon: string;
    lastAccessed: number;
  };

export type RelativeTime = {
  unit: "now" | "minutes" | "hours" | "yesterday" | "days";
  count: number;
};

// ---- "Bring your data over" (Home import card and sheet) -----------------

/** Data types the sheet offers; cookies and sessions are never among them. */
export type ImportType =
  | "bookmarks"
  | "passwords"
  | "history"
  | "formdata"
  | "payments"
  | "extensions";

/** One profile of a browser Trome can import from. */
export type ImportProfile = {
  /** Firefox migrator key, e.g. "chrome", "chromium-edge". */
  source: string;
  profileId: string;
  /** Browser name to show, e.g. "Chrome". */
  browser: string;
  /** Profile name to show, e.g. "Công việc". */
  profile: string;
  types: ImportType[];
  /** The browser looks open. */
  running: boolean;
};

export type ImportCardState = "" | "done" | "dismissed";

export type ImportTypeResult = {
  type: ImportType;
  ok: boolean;
  count: number | null;
  /** "locked": the open browser holds the file; "undecryptable": Chrome's
   * newer password encryption. */
  reason?: "locked" | "undecryptable";
};

export type ImportOutcome = "ok" | "partial" | "failed" | "close-browser";

/** One profile of a run kept by the browser. */
export type ImportJobEntry = {
  source: string;
  profileId: string;
  phase: "waiting" | "running" | "finished";
  outcome?: ImportOutcome | "error";
  results: ImportTypeResult[];
};

/** The run in progress (or the last one not shown yet). */
export type ImportJob = {
  id: number;
  done: boolean;
  entries: ImportJobEntry[];
};

export type ImportStatus = {
  state: ImportCardState;
  busy: boolean;
  profiles: ImportProfile[];
  job: ImportJob | null;
};

export type ImportStartReply = {
  status: "started" | "busy" | "invalid";
  job: ImportJob | null;
};

export type CsvImportResult = {
  status: "done" | "cancelled" | "error" | "busy";
  added: number;
  modified: number;
  failed: number;
};

export type ImportSheetState = {
  phase: "pick" | "running" | "done";
  profiles: ImportProfile[];
  /** Keys (see `profileKey`) of the checked profiles. */
  selected: string[];
  types: ImportType[];
  job: ImportJob | null;
  /** Set when starting was refused (busy or invalid). */
  refused: "busy" | "invalid" | null;
  csv:
    | { phase: "idle" | "running" }
    | { phase: "finished"; result: CsvImportResult };
};

export type ImportSheetAction =
  | { kind: "toggleProfile"; key: string }
  | { kind: "selectAll"; on: boolean }
  | { kind: "toggleType"; type: ImportType }
  | { kind: "started"; reply: ImportStartReply | null }
  | { kind: "job"; job: ImportJob | null }
  | { kind: "retryFailed" }
  | { kind: "csvStarted" }
  | { kind: "csvFinished"; result: CsvImportResult | null };
