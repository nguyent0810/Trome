// SPDX-License-Identifier: MPL-2.0

/**
 * Workspace sync rides on Firefox Sync. Until a Sync account is set up there
 * is nothing to sync, so a window does not import the sync controller (and
 * services-sync with it, about 20 ms of startup) before then.
 */

/** Set by Firefox Sync once an account is connected; cleared on sign-out. */
export const SYNC_ACCOUNT_PREF = "services.sync.username";
/** Dedicated profile of tools/workspace-sync/verify-browser.ts. */
export const SYNC_MANUAL_TEST_PREF = "floorp.workspaces.sync.manual-test";

export type SyncGatePrefs = {
  readString(name: string): string;
  readBool(name: string): boolean;
  addObserver(name: string, callback: () => void): void;
  removeObserver(name: string, callback: () => void): void;
};

export function isWorkspaceSyncConfigured(
  prefs: Pick<SyncGatePrefs, "readString" | "readBool">,
): boolean {
  return prefs.readString(SYNC_ACCOUNT_PREF) !== "" ||
    prefs.readBool(SYNC_MANUAL_TEST_PREF);
}

/**
 * Calls `start` once: now if Sync is configured, otherwise when it becomes
 * configured (sign-in while the window is open). Returns a function that
 * stops waiting.
 */
export function startWhenWorkspaceSyncConfigured(
  prefs: SyncGatePrefs,
  start: () => void,
): () => void {
  if (isWorkspaceSyncConfigured(prefs)) {
    start();
    return () => {};
  }
  const watched = [SYNC_ACCOUNT_PREF, SYNC_MANUAL_TEST_PREF];
  let waiting = true;
  const stop = () => {
    if (!waiting) return;
    waiting = false;
    for (const name of watched) prefs.removeObserver(name, onChange);
  };
  const onChange = () => {
    if (!isWorkspaceSyncConfigured(prefs)) return;
    stop();
    start();
  };
  for (const name of watched) prefs.addObserver(name, onChange);
  return stop;
}
