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
const TIMEOUT_MS = 2000;
const UNAVAILABLE: SocialAppsReply = { available: false, apps: [] };

function call(
  invoke: (callback: (data: string) => void) => void,
): Promise<string | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), TIMEOUT_MS);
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

/** Snapshot of the right-hand social rail; "unavailable" outside Trome. */
export async function fetchSocialApps(
  includeIcons: boolean,
): Promise<SocialAppsReply> {
  const get = nr.NRGetSocialApps;
  if (typeof get !== "function") return UNAVAILABLE;
  const raw = await call((cb) => get(includeIcons, cb));
  return raw === null ? UNAVAILABLE : parseSocialAppsReply(raw);
}

/** Open the app in the right-hand panel. Resolves whether it opened. */
export async function openSocialApp(panelId: string): Promise<boolean> {
  const open = nr.NROpenSocialApp;
  if (typeof open !== "function") return false;
  const raw = await call((cb) => open(panelId, cb));
  try {
    return raw !== null && JSON.parse(raw)?.opened === true;
  } catch {
    return false;
  }
}
