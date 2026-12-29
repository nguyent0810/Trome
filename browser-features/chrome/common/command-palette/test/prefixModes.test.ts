// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import { CommandPaletteController } from "../controller.ts";
import {
  getPaletteCommands,
  getShortcutForAction,
  isTabCommand,
} from "../command-registry.ts";
import { isAppCommand } from "../social/social-apps.ts";
import { foldText } from "../utils/text-fold.ts";
import {
  getConfig,
  isEnabled as isShortcutsEnabled,
  setEnabled as setShortcutsEnabled,
} from "../../keyboard-shortcut/config.ts";
import { SHORTCUTS_OFF_ROW_ID } from "../prefix-modes.ts";

/** Waits out the 30 ms search debounce. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 60));

async function search(query: string): Promise<CommandPaletteController> {
  const ctrl = new CommandPaletteController(window);
  ctrl.updateSearch(query);
  await flush();
  return ctrl;
}

async function testCommandModeListsOnlyCommands(): Promise<void> {
  const ctrl = await search(">");
  try {
    const rows = ctrl.state.filteredCommands();
    assert(rows.length > 10, `">" lists the commands (got ${rows.length})`);
    for (const row of rows) {
      assert(!isTabCommand(row.id), `no open tab in ">" (${row.id})`);
      assert(!isAppCommand(row.id), `no sidebar app in ">" (${row.id})`);
      assert(!row.id.startsWith("__"), `no pseudo row in ">" (${row.id})`);
    }
  } finally {
    ctrl.destroy();
  }
}

async function testCommandModeFiltersWithoutMarks(): Promise<void> {
  const reload = getPaletteCommands(window).find((c) => c.id === "gecko-reload");
  assert(reload, "gecko-reload is a palette command");
  // The label in the UI language, typed without marks ("tai lai trang").
  const ctrl = await search(`> ${foldText(reload.label)}`);
  try {
    const rows = ctrl.state.filteredCommands();
    assertEquals(rows[0]?.id, "gecko-reload", "best match first");
    assert(rows.every((r) => !isTabCommand(r.id)), "still commands only");
  } finally {
    ctrl.destroy();
  }
}

async function testShortcutModeListsBoundKeys(): Promise<void> {
  const ctrl = await search("?");
  try {
    const rows = ctrl.state.filteredCommands();
    const bound = Object.values(getConfig().shortcuts).map((s) => s.action);
    assertEquals(
      new Set(rows.map((r) => r.id)).size,
      new Set(bound).size,
      "one row per bound action",
    );
    for (const row of rows) {
      assert(getShortcutForAction(row.id), `row ${row.id} shows its key`);
      assert(row.label && row.label !== row.id, `row ${row.id} has a name`);
    }
  } finally {
    ctrl.destroy();
  }
}

async function testShortcutModeMatchesKeys(): Promise<void> {
  const palette = Object.values(getConfig().shortcuts).find((s) =>
    s.action === "floorp-toggle-command-palette"
  );
  assert(palette, "the palette has a shortcut");
  const key = getShortcutForAction("floorp-toggle-command-palette");
  assert(key, "palette shortcut label");
  const ctrl = await search(`? ${key.toLowerCase()}`);
  try {
    const ids = ctrl.state.filteredCommands().map((r) => r.id);
    assertEquals(ids[0], "floorp-toggle-command-palette", `"? ${key}" finds it`);
  } finally {
    ctrl.destroy();
  }
}

async function testShortcutModeWhenOff(): Promise<void> {
  const wasEnabled = isShortcutsEnabled();
  setShortcutsEnabled(false);
  const ctrl = await search("?");
  try {
    const rows = ctrl.state.filteredCommands();
    assertEquals(rows.length, 1, "one explanatory row");
    assertEquals(rows[0].id, SHORTCUTS_OFF_ROW_ID, "says shortcuts are off");
  } finally {
    ctrl.destroy();
    setShortcutsEnabled(wasEnabled);
  }
}

async function testAtListsNewModes(): Promise<void> {
  const ctrl = await search("@");
  try {
    const ids = ctrl.state.filteredCommands().map((r) => r.id);
    for (const id of ["__reserved:>", "__reserved:?"]) {
      assert(ids.includes(id), `"@" lists ${id}`);
    }
  } finally {
    ctrl.destroy();
  }
}

async function testStepChoicesMatchWithoutMarks(): Promise<void> {
  const ctrl = new CommandPaletteController(window);
  try {
    ctrl.executeCommand({
      id: "__fold-step-test__",
      label: "Fold step test",
      description: "",
      category: "test",
      keywords: [],
      fn: () => {},
      steps: [{
        id: "pick",
        label: "Pick",
        placeholder: "Pick",
        choices: [
          { label: "Đồng bộ", value: "sync" },
          { label: "Tải xuống", value: "downloads" },
        ],
      }],
    });
    ctrl.updateSearch("dong");
    await flush();
    assertEquals(
      ctrl.state.filteredStepChoices().map((c) => c.label).join(),
      "Đồng bộ",
      "step choices fold marks too",
    );
  } finally {
    ctrl.destroy();
  }
}

const tests: TestCase[] = [
  { name: "> lists only commands", fn: testCommandModeListsOnlyCommands },
  { name: "> filters without marks", fn: testCommandModeFiltersWithoutMarks },
  { name: "? lists every bound key", fn: testShortcutModeListsBoundKeys },
  { name: "? matches key names", fn: testShortcutModeMatchesKeys },
  { name: "? says when shortcuts are off", fn: testShortcutModeWhenOff },
  { name: "@ lists the new modes", fn: testAtListsNewModes },
  { name: "step choices match without marks", fn: testStepChoicesMatchWithoutMarks },
];

export async function runAllTests(): Promise<void> {
  await runTests("prefixModes.test.ts", tests);
}
