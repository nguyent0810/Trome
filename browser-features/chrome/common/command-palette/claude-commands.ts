// SPDX-License-Identifier: MPL-2.0

/**
 * "Claude controls Trome" in the palette: turn the local OS API server on or
 * off, and open the Claude window (only while the server is on; the window
 * comes from the server's own `POST /windows/claude`, see TromeControl).
 */

import i18next from "i18next";
import type { PaletteCommand } from "./types.ts";
import { OS_ENABLED_PREF } from "#modules/modules/os-server/trome/defines.ts";

export const CLAUDE_TOGGLE_COMMAND_ID = "trome-claude-toggle";
export const CLAUDE_WINDOW_COMMAND_ID = "trome-claude-window";

const TROME_CONTROL_MODULE =
  "resource://noraneko/modules/os-server/trome/TromeControl.sys.mjs";

const t = (key: string, defaultValue: string): string =>
  i18next.t(`commandPalette.trome.${key}`, { defaultValue });

/** Floorp's older switch; either pref keeps the local server running. */
const MCP_ENABLED_PREF = "floorp.mcp.enabled";

function isServerOn(): boolean {
  try {
    return Services.prefs.getBoolPref(OS_ENABLED_PREF, false) ||
      Services.prefs.getBoolPref(MCP_ENABLED_PREF, false);
  } catch {
    return false;
  }
}

/** On sets `floorp.os.enabled`; off clears both prefs, so off means off. */
function setServerOn(on: boolean): void {
  Services.prefs.setBoolPref(OS_ENABLED_PREF, on);
  if (!on) Services.prefs.setBoolPref(MCP_ENABLED_PREF, false);
}

const KEYWORDS = [
  "claude",
  "mcp",
  "ai",
  "agent",
  "automation",
  "os api",
  "dieu khien",
  "tu dong",
];

export function claudeCommands(): PaletteCommand[] {
  const on = isServerOn();
  const commands: PaletteCommand[] = [{
    id: CLAUDE_TOGGLE_COMMAND_ID,
    label: t("claudeToggle", "Toggle Claude Control of Trome"),
    description: on
      ? t(
        "claudeToggleOn",
        "On: Claude Code and Claude Desktop can control Trome",
      )
      : t("claudeToggleOff", "Off: turn on the local server for Claude"),
    category: "tools",
    keywords: KEYWORDS,
    fn: () => {
      setServerOn(!isServerOn());
    },
  }];
  if (on) {
    commands.push({
      id: CLAUDE_WINDOW_COMMAND_ID,
      label: t("claudeWindow", "Open Claude Window"),
      description: t(
        "claudeWindowDescription",
        "Show the window where Claude works, without taking over your screen",
      ),
      category: "tools",
      keywords: [...KEYWORDS, "window", "cua so"],
      fn: () => {
        try {
          const { TromeControl } = ChromeUtils.importESModule(
            TROME_CONTROL_MODULE,
          ) as { TromeControl: { openClaudeWindow(): Promise<boolean> } };
          TromeControl.openClaudeWindow().then((opened) => {
            if (!opened) {
              console.warn("[command-palette] The Claude window did not open");
            }
          });
        } catch (error) {
          console.error("[command-palette] Claude window unavailable", error);
        }
      },
    });
  }
  return commands;
}
