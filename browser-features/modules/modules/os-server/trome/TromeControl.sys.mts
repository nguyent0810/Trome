/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * What the Trome settings page and the command palette need from "Claude
 * controls Trome": is the local server answering, open the Claude window,
 * copy a text. The Claude window is opened through the server's own
 * `POST /windows/claude` route, so there is one implementation of it; where
 * that route does not exist the feature reports itself unavailable.
 */

import {
  DEFAULT_OS_PORT,
  OS_ENABLED_PREF,
  OS_PORT_PREF,
  OS_TOKEN_PREF,
} from "./defines.ts";

const MCP_ENABLED_PREF = "floorp.mcp.enabled";
const REQUEST_TIMEOUT_MS = 3000;

export interface TromeServerState {
  /** `floorp.os.enabled` or `floorp.mcp.enabled` is on. */
  enabled: boolean;
  /** The server answered `/health` with the current token. */
  running: boolean;
  port: number;
  /** `POST /windows/claude` exists on this build. */
  claudeWindow: boolean;
}

type FetchResponse = { ok: boolean; status: number; json(): Promise<unknown> };
type Fetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: unknown;
  },
) => Promise<FetchResponse>;

function serverPort(): number {
  return Services.prefs.getIntPref(OS_PORT_PREF, DEFAULT_OS_PORT);
}

function isEnabled(): boolean {
  return Services.prefs.getBoolPref(OS_ENABLED_PREF, false) ||
    Services.prefs.getBoolPref(MCP_ENABLED_PREF, false);
}

/** A request to this browser's own server; null when it does not answer. */
async function request(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<FetchResponse | null> {
  const fetchFn = (globalThis as unknown as { fetch?: Fetch }).fetch;
  if (!fetchFn || !isEnabled()) return null;
  const token = Services.prefs.getStringPref(OS_TOKEN_PREF, "");
  const controller = new AbortController();
  const { setTimeout, clearTimeout } = ChromeUtils.importESModule(
    "resource://gre/modules/Timer.sys.mjs",
  );
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetchFn(`http://127.0.0.1:${serverPort()}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: controller.signal,
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const TromeControl = {
  async state(): Promise<TromeServerState> {
    const port = serverPort();
    const enabled = isEnabled();
    const health = enabled ? await request("GET", "/health") : null;
    const running = health?.ok === true;
    const windows = running ? await request("GET", "/windows") : null;
    return { enabled, running, port, claudeWindow: windows?.ok === true };
  },

  /** Open (or show) the Claude window; false when it could not. */
  async openClaudeWindow(): Promise<boolean> {
    const response = await request("POST", "/windows/claude", { show: true });
    return response?.ok === true;
  },

  copyText(text: string): void {
    (Cc["@mozilla.org/widget/clipboardhelper;1"].getService(
      Ci.nsIClipboardHelper,
    ) as nsIClipboardHelper).copyString(text);
  },
};
