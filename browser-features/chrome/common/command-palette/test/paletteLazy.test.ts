// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * The palette builds its command catalogue on first open, not when a window
 * starts. The timings printed here are what the old eager build cost each
 * window at startup (TROME-R6-PROFILE §6.7 measured ~12.5 ms in a profile).
 */

import { createRoot } from "solid-js";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import {
  getGestureCatalogueBuildCount,
  getPaletteCommands,
  invalidateCache,
} from "../command-registry.ts";
import { CommandPaletteService } from "../service.ts";
import { COMMAND_PALETTE_SELECTABLE_COMMANDS_PREF } from "../config.ts";
import type { CommandPaletteWindow } from "../types.ts";

/** A browser-like window that records idle callbacks instead of running them. */
function standInWindow() {
  const target = new EventTarget();
  const idle: (() => void)[] = [];
  const win = Object.assign(target, {
    closed: false,
    // deno-lint-ignore no-window-prefix -- the real Window's timers back the stand-in.
    setTimeout: (fn: () => void, ms?: number) => window.setTimeout(fn, ms),
    // deno-lint-ignore no-window-prefix -- the real Window's timers back the stand-in.
    clearTimeout: (id?: number) => window.clearTimeout(id),
    requestIdleCallback(fn: () => void): number {
      idle.push(fn);
      return idle.length;
    },
    cancelIdleCallback(): void {},
  }) as unknown as CommandPaletteWindow;
  return { win, idle };
}

/** Starting a window's palette service builds nothing. */
function testServiceStartBuildsNothing(): void {
  const saved = Services.prefs.prefHasUserValue(
      COMMAND_PALETTE_SELECTABLE_COMMANDS_PREF,
    )
    ? Services.prefs.getStringPref(COMMAND_PALETTE_SELECTABLE_COMMANDS_PREF)
    : null;
  // A profile that already cached the settings catalogue.
  Services.prefs.setStringPref(
    COMMAND_PALETTE_SELECTABLE_COMMANDS_PREF,
    JSON.stringify([{ id: "gecko-back", label: "Back", category: "nav" }]),
  );
  invalidateCache();
  const before = getGestureCatalogueBuildCount();
  const { win, idle } = standInWindow();
  const root = createRoot((dispose) => ({
    service: new CommandPaletteService(win),
    dispose,
  }));
  try {
    assertEquals(
      getGestureCatalogueBuildCount(),
      before,
      "no catalogue build when a window starts",
    );
    assertEquals(idle.length, 0, "and nothing queued for idle time");

    win.dispatchEvent(new Event("floorp-command-palette-toggle"));
    assert(
      getGestureCatalogueBuildCount() > before,
      "the first open builds the catalogue",
    );
    assertEquals(idle.length, 1, "the settings copy is refreshed when idle");
  } finally {
    root.service.getController(win)?.hidePalette();
    root.dispose();
    if (saved === null) {
      Services.prefs.clearUserPref(COMMAND_PALETTE_SELECTABLE_COMMANDS_PREF);
    } else {
      Services.prefs.setStringPref(
        COMMAND_PALETTE_SELECTABLE_COMMANDS_PREF,
        saved,
      );
    }
  }
}

/** A fresh profile gets the settings catalogue once the window is idle. */
function testFirstRunCachesWhenIdle(): void {
  const saved = Services.prefs.prefHasUserValue(
      COMMAND_PALETTE_SELECTABLE_COMMANDS_PREF,
    )
    ? Services.prefs.getStringPref(COMMAND_PALETTE_SELECTABLE_COMMANDS_PREF)
    : null;
  Services.prefs.setStringPref(COMMAND_PALETTE_SELECTABLE_COMMANDS_PREF, "[]");
  const { win, idle } = standInWindow();
  const root = createRoot((dispose) => ({
    service: new CommandPaletteService(win),
    dispose,
  }));
  try {
    assertEquals(idle.length, 1, "queued for idle time, not run now");
    idle[0]();
    const cached = JSON.parse(
      Services.prefs.getStringPref(COMMAND_PALETTE_SELECTABLE_COMMANDS_PREF),
    ) as { id: string }[];
    assert(cached.length > 10, "the catalogue was cached");
    assert(
      cached.some((c) => c.id === "trome-translate-vi") &&
        cached.some((c) => c.id === "trome-pop-out"),
      "page tools are offered for shortcuts whatever the current tab",
    );
  } finally {
    root.dispose();
    if (saved === null) {
      Services.prefs.clearUserPref(COMMAND_PALETTE_SELECTABLE_COMMANDS_PREF);
    } else {
      Services.prefs.setStringPref(
        COMMAND_PALETTE_SELECTABLE_COMMANDS_PREF,
        saved,
      );
    }
  }
}

/** Prints what one catalogue build costs: the work moved off startup. */
function testMeasureCatalogueBuild(): void {
  const samples: number[] = [];
  for (let i = 0; i < 7; i++) {
    invalidateCache();
    const start = performance.now();
    getPaletteCommands(window);
    samples.push(performance.now() - start);
  }
  const sorted = [...samples].sort((a, b) => a - b);
  console.info(
    `[paletteLazy] catalogue build ms: first ${samples[0].toFixed(2)}, ` +
      `median ${sorted[3].toFixed(2)}, all ${
        samples.map((s) => s.toFixed(2)).join(" ")
      }`,
  );
  assert(samples.every((s) => s >= 0), "timings were taken");
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    {
      name: "a window start builds no command catalogue",
      fn: testServiceStartBuildsNothing,
    },
    {
      name: "a fresh profile caches the catalogue when idle",
      fn: testFirstRunCachesWhenIdle,
    },
    { name: "measure one catalogue build", fn: testMeasureCatalogueBuild },
  ];
  await runTests("paletteLazy.test.ts", tests);
}
