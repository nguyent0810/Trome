/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * "Claude điều khiển Trome": prefs through the settings RPC, and what only
 * the browser can do (is the server answering, open the Claude window, copy)
 * through TromeControl when this page is privileged. Without it the section
 * still works from prefs; status reads "unknown" and the window button
 * hides.
 */

import { rpc } from "../../lib/rpc/rpc.ts";
import {
  CHROME_EVAL_PREF,
  claudeCodeCommand,
  claudeDesktopConfig,
  DEFAULT_DENO_PATH,
  DEFAULT_OS_PORT,
  DEFAULT_SERVER_ENTRY,
  DENO_PATH_PREF,
  newToken,
  orDefault,
  OS_ENABLED_PREF,
  OS_PORT_PREF,
  OS_TOKEN_PREF,
  OVERLAY_PREF,
  SERVER_ENTRY_PREF,
} from "../../../../modules/modules/os-server/trome/defines.ts";
import type { ClaudeServerStatus, ClaudeSettings } from "./types.ts";

export {
  CHROME_EVAL_PREF,
  claudeCodeCommand,
  claudeDesktopConfig,
  DEFAULT_DENO_PATH,
  DEFAULT_SERVER_ENTRY,
  OS_ENABLED_PREF,
  OVERLAY_PREF,
};

/** The older pref that also starts the local server (Floorp's MCP switch). */
export const MCP_ENABLED_PREF = "floorp.mcp.enabled";

export const TROME_CONTROL_MODULE =
  "resource://noraneko/modules/os-server/trome/TromeControl.sys.mjs";

interface TromeControlApi {
  state(): Promise<{
    enabled: boolean;
    running: boolean;
    port: number;
    claudeWindow: boolean;
  }>;
  openClaudeWindow(): Promise<boolean>;
  copyText(text: string): void;
}

/** TromeControl, or null where the page is not privileged. */
export function tromeControl(): TromeControlApi | null {
  try {
    const chromeUtils = (globalThis as unknown as {
      ChromeUtils?: { importESModule(url: string): unknown };
    }).ChromeUtils;
    if (!chromeUtils) return null;
    const module = chromeUtils.importESModule(TROME_CONTROL_MODULE) as {
      TromeControl?: TromeControlApi;
    };
    return module.TromeControl ?? null;
  } catch {
    return null;
  }
}

export async function readClaudeSettings(): Promise<ClaudeSettings> {
  const [
    osEnabled,
    mcpEnabled,
    chromeEval,
    overlay,
    denoPath,
    serverEntry,
    port,
  ] = await Promise.all([
    rpc.getBoolPref(OS_ENABLED_PREF),
    rpc.getBoolPref(MCP_ENABLED_PREF),
    rpc.getBoolPref(CHROME_EVAL_PREF),
    rpc.getBoolPref(OVERLAY_PREF),
    rpc.getStringPref(DENO_PATH_PREF),
    rpc.getStringPref(SERVER_ENTRY_PREF),
    rpc.getIntPref(OS_PORT_PREF),
  ]);
  return {
    // Either pref starts the server; the switch shows whether it is on.
    osEnabled: (osEnabled ?? false) || (mcpEnabled ?? false),
    chromeEval: chromeEval ?? false,
    overlay: overlay ?? false,
    denoPath: orDefault(denoPath, DEFAULT_DENO_PATH),
    serverEntry: orDefault(serverEntry, DEFAULT_SERVER_ENTRY),
    port: port ?? DEFAULT_OS_PORT,
  };
}

export type ClaudeSwitchId = "osEnabled" | "chromeEval" | "overlay";

export const CLAUDE_SWITCH_PREFS: Record<ClaudeSwitchId, string> = {
  osEnabled: OS_ENABLED_PREF,
  chromeEval: CHROME_EVAL_PREF,
  overlay: OVERLAY_PREF,
};

/**
 * Turning the server off clears `floorp.mcp.enabled` too: either pref keeps
 * it running, and "off" must mean off.
 */
export async function writeClaudeSwitch(
  id: ClaudeSwitchId,
  value: boolean,
): Promise<void> {
  await rpc.setBoolPref(CLAUDE_SWITCH_PREFS[id], value);
  if (id === "osEnabled" && !value) {
    await rpc.setBoolPref(MCP_ENABLED_PREF, false);
  }
}

/**
 * A new token for the local server. A running server restarts with it and
 * rewrites its token file; Claude reconnects with the new one.
 */
export function rotateToken(uuid: string = crypto.randomUUID()): Promise<void> {
  return rpc.setStringPref(OS_TOKEN_PREF, newToken(uuid));
}

export async function readServerStatus(
  settings: ClaudeSettings,
): Promise<ClaudeServerStatus> {
  const control = tromeControl();
  if (!control) {
    return {
      kind: settings.osEnabled ? "unknown" : "off",
      port: settings.port,
      claudeWindow: false,
    };
  }
  try {
    const state = await control.state();
    return {
      kind: !state.enabled ? "off" : state.running ? "running" : "starting",
      port: state.port,
      claudeWindow: state.claudeWindow,
    };
  } catch {
    return { kind: "unknown", port: settings.port, claudeWindow: false };
  }
}

/** Copy through the browser's clipboard helper, else the web clipboard. */
export async function copyText(text: string): Promise<void> {
  const control = tromeControl();
  if (control) {
    control.copyText(text);
    return;
  }
  await navigator.clipboard.writeText(text);
}
