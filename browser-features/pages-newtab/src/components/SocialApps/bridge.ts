// SPDX-License-Identifier: MPL-2.0

import { parseSocialAppsReply } from "./socialApps.ts";
import type { SocialAppsReply } from "./types.ts";

type NRWindow = {
  NRGetSocialApps?: (
    includeIcons: boolean,
    callback: (data: string) => void,
  ) => void;
  NROpenSocialApp?: (panelId: string, callback: (data: string) => void) => void;
};

const nr = globalThis as unknown as NRWindow;
const UNAVAILABLE: SocialAppsReply = { available: false, apps: [] };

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
 * Snapshot of the right-hand social rail. "Unavailable" when the page has no
 * API (not Trome, or not the start page); `null` when the browser did not
 * answer in time, so callers can keep what they already show.
 */
export async function fetchSocialApps(
  includeIcons: boolean,
): Promise<SocialAppsReply | null> {
  const get = nr.NRGetSocialApps;
  if (typeof get !== "function") return UNAVAILABLE;
  // Favicon lookups hit Places; give them longer than a plain poll.
  const raw = await call(
    (cb) => get(includeIcons, cb),
    includeIcons ? 8000 : 3000,
  );
  return raw === null ? null : parseSocialAppsReply(raw);
}

/** Open the app in the right-hand panel. Resolves whether it opened. */
export async function openSocialApp(panelId: string): Promise<boolean> {
  const open = nr.NROpenSocialApp;
  if (typeof open !== "function") return false;
  const raw = await call((cb) => open(panelId, cb), 3000);
  try {
    return raw !== null && JSON.parse(raw)?.opened === true;
  } catch {
    return false;
  }
}
