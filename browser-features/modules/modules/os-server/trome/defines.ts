// SPDX-License-Identifier: MPL-2.0

/**
 * Prefs and connection text of "Claude controls Trome": shared by the
 * `/trome` routes, the Trome settings page and the command palette.
 * Plain data and pure functions only.
 */

/**
 * Either pref starts the local OS API (HTTP server on loopback), but
 * `floorp.os.enabled` is upstream Floorp OS's flag: it also downloads the
 * Sapphillon controller and its web frontend from GitHub (~64 MB, into the
 * profile) and runs them. Trome's switch only reads it (and clears it when
 * turned off); turning on writes MCP_ENABLED_PREF.
 */
export const OS_ENABLED_PREF = "floorp.os.enabled";
/** What "Claude điều khiển Trome" turns on: the server, nothing else. */
export const MCP_ENABLED_PREF = "floorp.mcp.enabled";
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

/**
 * Observer topic: an app's unread count or dot changed. Data: JSON
 * `{id, unreadCount, unreadDot}`. Fired once per change by the app bar of
 * the preload-owner window.
 * Core (os-server/browser/wait.sys.mts, os-apis/web/ClaudeWindow.sys.mts,
 * tray/WindowsTray.sys.mts) imports this and CLAUDE_WINDOW_ATTR from here.
 */
export const UNREAD_CHANGED_TOPIC = "trome-unread-changed";
/** Attribute on the Claude window's root element. Shared with core. */
export const CLAUDE_WINDOW_ATTR = "trome-claude-window";
/** Observer topic (from core): an OS API tab instance ended. Data: its id. */
export const OS_INSTANCE_DESTROYED_TOPIC = "trome-os-instance-destroyed";
/** The environment variable the MCP server reads the port from. */
export const MCP_PORT_ENV = "TROME_OS_PORT";

/** Name of the MCP server in Claude's configuration. */
export const MCP_SERVER_NAME = "trome";

/** A pref value, or the default when it is unset or blank. */
export function orDefault(value: string | null | undefined, fallback: string) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

/**
 * Single-quote a path for PowerShell (a quote inside is doubled, as
 * PowerShell reads it); Windows paths without quotes read the same in
 * POSIX shells.
 */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * The command that adds the server to Claude Code for every project. A port
 * other than the default goes in as TROME_OS_PORT. `--env` follows the name:
 * it takes several values, so before the name it would swallow it.
 */
export function claudeCodeCommand(
  denoPath: string,
  entry: string,
  port: number = DEFAULT_OS_PORT,
): string {
  const env = port === DEFAULT_OS_PORT ? "" : ` --env ${MCP_PORT_ENV}=${port}`;
  return `claude mcp add --scope user ${MCP_SERVER_NAME}${env} -- ${
    shellQuote(denoPath)
  } run -A ${shellQuote(entry)}`;
}

/** The `mcpServers` block to merge into claude_desktop_config.json. */
export function claudeDesktopConfig(
  denoPath: string,
  entry: string,
  port: number = DEFAULT_OS_PORT,
): string {
  return JSON.stringify(
    {
      mcpServers: {
        [MCP_SERVER_NAME]: {
          command: denoPath,
          args: ["run", "-A", entry],
          ...(port === DEFAULT_OS_PORT
            ? {}
            : { env: { [MCP_PORT_ENV]: String(port) } }),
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
