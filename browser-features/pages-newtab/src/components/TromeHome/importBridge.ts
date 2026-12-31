// SPDX-License-Identifier: MPL-2.0

import {
  parseCsvReply,
  parseImportStatus,
  parseJobReply,
  parseStartReply,
} from "./importData.ts";
import type {
  CsvImportResult,
  ImportCardState,
  ImportJob,
  ImportStartReply,
  ImportStatus,
} from "./types.ts";

/**
 * The start page's import API (NRStartPage actor). Absent outside Trome's
 * start page; every call then resolves to "nothing to import".
 */
type ImportWindow = {
  NRImportStatus?: (force: boolean, callback: (data: string) => void) => void;
  NRImportStart?: (request: string, callback: (data: string) => void) => void;
  NRImportJob?: (ack: boolean, callback: (data: string) => void) => void;
  NRImportPasswordsCsv?: (callback: (data: string) => void) => void;
  NRImportSetState?: (state: string, callback: (data: string) => void) => void;
  NROpenSync?: () => void;
};

const page = globalThis as unknown as ImportWindow;

function call(
  invoke: (callback: (data: string) => void) => void,
  timeoutMs: number,
): Promise<string | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    try {
      invoke((data) => {
        clearTimeout(timer);
        resolve(data);
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

/**
 * Profiles to offer and any run in progress. Without `force` the browser
 * answers from one pref read when the card was finished or hidden; with it
 * (the sheet opens) the browser looks at the other browsers again.
 */
export async function fetchImportStatus(
  force: boolean,
): Promise<ImportStatus | null> {
  const status = page.NRImportStatus;
  if (typeof status !== "function") return null;
  return parseImportStatus(await call((cb) => status(force, cb), 30_000));
}

/** Start a run in the browser; it carries on if this page goes away. */
export async function startImport(request: {
  profiles: { source: string; profileId: string }[];
  types: string[];
  otherFolderLabel: string;
}): Promise<ImportStartReply | null> {
  const start = page.NRImportStart;
  if (typeof start !== "function") return null;
  return parseStartReply(
    await call((cb) => start(JSON.stringify(request), cb), 30_000),
  );
}

/** The run's progress; `ack` once a finished run was shown. */
export async function fetchImportJob(ack: boolean): Promise<ImportJob | null> {
  const get = page.NRImportJob;
  if (typeof get !== "function") return null;
  return parseJobReply(await call((cb) => get(ack, cb), 10_000));
}

/** Pick a password CSV exported from Chrome; the browser imports it. */
export async function importPasswordsCsv(): Promise<CsvImportResult | null> {
  const run = page.NRImportPasswordsCsv;
  if (typeof run !== "function") return null;
  // The file picker waits for the user.
  return parseCsvReply(await call((cb) => run(cb), 30 * 60_000));
}

export async function saveImportCardState(
  state: ImportCardState,
): Promise<boolean> {
  const save = page.NRImportSetState;
  if (typeof save !== "function") return false;
  const raw = await call((cb) => save(state, cb), 3000);
  try {
    return raw !== null && JSON.parse(raw)?.saved === true;
  } catch {
    return false;
  }
}

export function openSyncSettings(): void {
  try {
    page.NROpenSync?.();
  } catch {
    // The page outlived its actor.
  }
}
