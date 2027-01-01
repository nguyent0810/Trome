// SPDX-License-Identifier: MPL-2.0

/**
 * Prefs and connection text of "Claude controls Trome": shared by the
 * `/trome` routes, the Trome settings page and the command palette.
 * Plain data and pure functions only.
 */

/** The local OS API (HTTP server on loopback) is on. */
export const OS_ENABLED_PREF = "floorp.os.enabled";
export const OS_PORT_PREF = "floorp.os.server.port";
export const OS_TOKEN_PREF = "floorp.os.server.token";
export const DEFAULT_OS_PORT = 58261;

/** `POST /trome/chrome-eval` answers only while this is on (default off). */
export const CHROME_EVAL_PREF = "trome.mcp.chromeEval.enabled";
/** The "being controlled" overlay on pages Claude attaches to (default off). */
export const OVERLAY_PREF = "trome.mcp.overlay.enabled";
/** deno.exe that runs the MCP server; empty: DEFAULT_DENO_PATH. */
export const DENO_PATH_PREF = "trome.mcp.denoPath";
/** The MCP server entry (tools/trome-mcp/main.ts); empty: default. */
export const SERVER_ENTRY_PREF = "trome.mcp.serverEntry";

export const DEFAULT_DENO_PATH =
  "C:\\Users\\Admin\\AppData\\Local\\Microsoft\\WinGet\\Packages\\DenoLand.Deno_Microsoft.Winget.Source_8wekyb3d8bbwe\\deno.exe";
export const DEFAULT_SERVER_ENTRY =
  "C:\\Users\\Admin\\Downloads\\temp\\Floorp\\tools\\trome-mcp\\main.ts";

/** Name of the MCP server in Claude's configuration. */
export const MCP_SERVER_NAME = "trome";

/** A pref value, or the default when it is unset or blank. */
export function orDefault(value: string | null | undefined, fallback: string) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

/** The command that adds the server to Claude Code for every project. */
export function claudeCodeCommand(denoPath: string, entry: string): string {
  return `claude mcp add --scope user ${MCP_SERVER_NAME} -- "${denoPath}" run -A "${entry}"`;
}

/** The `mcpServers` block of claude_desktop_config.json. */
export function claudeDesktopConfig(denoPath: string, entry: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        [MCP_SERVER_NAME]: {
          command: denoPath,
          args: ["run", "-A", entry],
        },
      },
    },
    null,
    2,
  );
}

/** A new bearer token for the local server. */
export function newToken(uuid: string): string {
  return uuid.replace(/[{}]/g, "");
}
