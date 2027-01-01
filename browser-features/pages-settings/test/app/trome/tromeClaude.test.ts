// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * "Claude điều khiển Trome" on the Trome page: the text that connects
 * Claude Code and Claude Desktop, the prefs its switches drive, the token
 * change, and a string for every key the section uses in both locales.
 */

import enUS from "../../../src/lib/i18n/locales/en-US.json" with {
  type: "json",
};
import viVN from "../../../src/lib/i18n/locales/vi-VN.json" with {
  type: "json",
};
import sectionSource from "../../../src/app/trome/claude-section.tsx?raw";
import pageSource from "../../../src/app/trome/page.tsx?raw";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../../chrome/test/utils/test_harness.ts";
import {
  CLAUDE_SWITCH_PREFS,
  claudeCodeCommand,
  claudeDesktopConfig,
  DEFAULT_DENO_PATH,
  DEFAULT_SERVER_ENTRY,
  MCP_ENABLED_PREF,
  readClaudeSettings,
  rotateToken,
  writeClaudeSwitch,
} from "../../../src/app/trome/claude.ts";
import {
  newToken,
  orDefault,
} from "../../../../modules/modules/os-server/trome/defines.ts";

function lookup(table: unknown, key: string): unknown {
  return key.split(".").reduce<unknown>(
    (node, part) =>
      node && typeof node === "object"
        ? (node as Record<string, unknown>)[part]
        : undefined,
    table,
  );
}

function testClaudeCodeCommand(): void {
  assertEquals(
    claudeCodeCommand(
      "C:\\deno\\deno.exe",
      "C:\\Floorp\\tools\\trome-mcp\\main.ts",
    ),
    "claude mcp add --scope user trome -- 'C:\\deno\\deno.exe' run -A 'C:\\Floorp\\tools\\trome-mcp\\main.ts'",
    "user-scope command, single-quoted for PowerShell and POSIX shells",
  );
  assertEquals(
    claudeCodeCommand("C:\\d.exe", "C:\\m.ts", 5175),
    "claude mcp add --scope user trome --env TROME_OS_PORT=5175 -- 'C:\\d.exe' run -A 'C:\\m.ts'",
    "a port other than 58261 goes in as TROME_OS_PORT, after the name",
  );
  assertEquals(
    claudeCodeCommand("C:\\it's\\d.exe", "m.ts"),
    "claude mcp add --scope user trome -- 'C:\\it''s\\d.exe' run -A 'm.ts'",
    "a quote in a path is doubled",
  );
  assert(DEFAULT_DENO_PATH.endsWith("\\deno.exe"), "default deno");
  assert(
    DEFAULT_SERVER_ENTRY.endsWith("\\Floorp\\tools\\trome-mcp\\main.ts"),
    "default entry in the Floorp repo",
  );
}

function testClaudeDesktopConfig(): void {
  const text = claudeDesktopConfig("C:\\d.exe", "C:\\m.ts");
  assertEquals(
    JSON.stringify(JSON.parse(text)),
    JSON.stringify({
      mcpServers: {
        trome: { command: "C:\\d.exe", args: ["run", "-A", "C:\\m.ts"] },
      },
    }),
    "claude_desktop_config.json block",
  );
  assert(text.includes('"C:\\\\d.exe"'), "backslashes escaped in JSON");
  assertEquals(
    JSON.parse(claudeDesktopConfig("d", "m", 5175)).mcpServers.trome.env
      .TROME_OS_PORT,
    "5175",
    "another port goes in env",
  );
  assert(
    !("env" in JSON.parse(text).mcpServers.trome),
    "no env on the default port",
  );
}

function testDefaultsAndToken(): void {
  assertEquals(orDefault("", "x"), "x", "empty pref");
  assertEquals(orDefault("  ", "x"), "x", "blank pref");
  assertEquals(orDefault(null, "x"), "x", "missing pref");
  assertEquals(orDefault(" y ", "x"), "y", "set pref");
  assertEquals(
    newToken("{0a1b2c3d-0000-4000-8000-000000000000}"),
    "0a1b2c3d-0000-4000-8000-000000000000",
    "uuid without braces, as the server makes them",
  );
  assertEquals(
    JSON.stringify(CLAUDE_SWITCH_PREFS),
    JSON.stringify({
      osEnabled: "floorp.mcp.enabled",
      chromeEval: "trome.mcp.chromeEval.enabled",
      overlay: "trome.mcp.overlay.enabled",
    }),
    "switch prefs",
  );
}

async function testReadsPrefsAndRotatesToken(): Promise<void> {
  const TOKEN = "floorp.os.server.token";
  const had = Services.prefs.prefHasUserValue(TOKEN);
  const before = Services.prefs.getStringPref(TOKEN, "");
  try {
    await rotateToken("{11111111-2222-4333-8444-555555555555}");
    assertEquals(
      Services.prefs.getStringPref(TOKEN, ""),
      "11111111-2222-4333-8444-555555555555",
      "new token stored where the server reads it",
    );
  } finally {
    if (had) Services.prefs.setStringPref(TOKEN, before);
    else Services.prefs.clearUserPref(TOKEN);
  }
  const settings = await readClaudeSettings();
  assertEquals(settings.chromeEval, false, "chrome-eval off by default");
  assertEquals(settings.overlay, false, "overlay off by default");
  assert(settings.denoPath.length > 0, "a deno path");
  assert(settings.port > 0, "a port");
}

/** Either pref runs the server: the switch shows it, and off clears both. */
async function testServerSwitchCoversBothPrefs(): Promise<void> {
  const OS = "floorp.os.enabled";
  const saved = [OS, MCP_ENABLED_PREF].map((name) => ({
    name,
    had: Services.prefs.prefHasUserValue(name),
    value: Services.prefs.getBoolPref(name, false),
  }));
  try {
    Services.prefs.setBoolPref(OS, false);
    Services.prefs.setBoolPref(MCP_ENABLED_PREF, true);
    assertEquals(
      (await readClaudeSettings()).osEnabled,
      true,
      "floorp.mcp.enabled alone shows as on",
    );
    Services.prefs.setBoolPref(MCP_ENABLED_PREF, false);
    await writeClaudeSwitch("osEnabled", true);
    assertEquals(Services.prefs.getBoolPref(MCP_ENABLED_PREF), true, "on");
    assertEquals(
      Services.prefs.getBoolPref(OS),
      false,
      "on never sets floorp.os.enabled (it downloads Floorp OS)",
    );
    Services.prefs.setBoolPref(OS, true);
    assertEquals(
      (await readClaudeSettings()).osEnabled,
      true,
      "floorp.os.enabled still shows as on",
    );
    await writeClaudeSwitch("osEnabled", false);
    assertEquals(Services.prefs.getBoolPref(OS), false, "os off");
    assertEquals(
      Services.prefs.getBoolPref(MCP_ENABLED_PREF),
      false,
      "mcp off too",
    );
  } finally {
    for (const pref of saved) {
      if (pref.had) Services.prefs.setBoolPref(pref.name, pref.value);
      else Services.prefs.clearUserPref(pref.name);
    }
  }
}

function testSectionIsOnPage(): void {
  assert(pageSource.includes("<ClaudeSection />"), "rendered by the page");
}

function testStringsExist(): void {
  const keys = new Set<string>([
    "trome.claude.title",
    "trome.claude.openWindow",
  ]);
  for (const match of sectionSource.matchAll(/t\("(trome\.claude\.[^"]+)"/g)) {
    keys.add(match[1]);
  }
  for (const id of ["osEnabled", "chromeEval", "overlay"]) {
    keys.add(`trome.claude.${id}.label`);
    keys.add(`trome.claude.${id}.description`);
  }
  for (const kind of ["checking", "off", "starting", "running", "unknown"]) {
    keys.add(`trome.claude.status.${kind}`);
  }
  for (
    const notice of [
      "copiedCode",
      "copiedDesktop",
      "tokenChanged",
      "copyFailed",
      "saveFailed",
      "windowFailed",
    ]
  ) {
    keys.add(`trome.claude.notice.${notice}`);
  }
  for (const key of keys) {
    for (const [name, table] of [["en-US", enUS], ["vi-VN", viVN]] as const) {
      const value = lookup(table, key);
      assert(
        typeof value === "string" && value.length > 0,
        `${name} has ${key}`,
      );
    }
  }
  assertEquals(
    lookup(viVN, "trome.claude.title"),
    "Claude điều khiển Trome",
    "Vietnamese section title",
  );
}

const tests: TestCase[] = [
  { name: "Claude Code command", fn: testClaudeCodeCommand },
  { name: "Claude Desktop config", fn: testClaudeDesktopConfig },
  { name: "defaults and token format", fn: testDefaultsAndToken },
  { name: "reads prefs, rotates token", fn: testReadsPrefsAndRotatesToken },
  {
    name: "server switch covers both prefs",
    fn: testServerSwitchCoversBothPrefs,
  },
  { name: "section is on the page", fn: testSectionIsOnPage },
  { name: "strings exist in both locales", fn: testStringsExist },
];

export async function runAllTests(): Promise<void> {
  await runTests("tromeClaude.test.ts", tests);
}
