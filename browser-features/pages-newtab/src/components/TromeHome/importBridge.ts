// SPDX-License-Identifier: MPL-2.0

import { parseImportStatus, parseRunReply } from "./importData.ts";
import type {
  ImportCardState,
  ImportRunReply,
  ImportStatus,
  ImportType,
} from "./types.ts";

/**
 * The start page's import API (NRStartPage actor). Absent outside Trome's
 * start page; every call then resolves to "nothing to import".
 */
type ImportWindow = {
  NRImportStatus?: (force: boolean, callback: (data: string) => void) => void;
  NRImportRun?: (request: string, callback: (data: string) => void) => void;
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
 * Profiles to offer. Without `force` the browser answers from one pref read
 * when the card was finished or hidden; the first real look at the other
 * browsers happens once per session.
 */
export async function fetchImportStatus(
  force: boolean,
): Promise<ImportStatus | null> {
  const status = page.NRImportStatus;
  if (typeof status !== "function") return null;
  return parseImportStatus(await call((cb) => status(force, cb), 30_000));
}

/** Import one profile; can take minutes with a long history. */
export async function runProfileImport(request: {
  source: string;
  profileId: string;
  types: ImportType[];
  otherFolderLabel: string;
}): Promise<ImportRunReply | null> {
  const run = page.NRImportRun;
  if (typeof run !== "function") return null;
  return parseRunReply(
    await call((cb) => run(JSON.stringify(request), cb), 30 * 60_000),
  );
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
