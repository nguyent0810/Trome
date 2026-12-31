// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  DEFAULT_IDLE_UNLOAD_MINUTES,
  idleUnloadMs,
  isPanelInView,
  mayUnloadInBackground,
  panelsToPreload,
  parseOpenedPanels,
  PRELOAD_IDLE_TIMEOUT_MS,
  rememberOpenedPanel,
  unloadsOnMemoryPressure,
} from "../utils/panel-lifecycle.ts";
import { socialPresetPanels } from "../utils/social-preset.ts";
import type { Panel, PanelSidebarConfig } from "../utils/type.ts";
import {
  assert,
  assertEquals,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

function panel(id: string, extra: Partial<Panel> = {}): Panel {
  return {
    id,
    type: "web",
    url: "https://example.com/",
    width: 0,
    icon: undefined,
    userContextId: undefined,
    zoomLevel: undefined,
    userAgent: false,
    extensionId: undefined,
    ...extra,
  };
}

const baseConfig: PanelSidebarConfig = {
  globalWidth: 400,
  autoUnload: false,
  position_start: true,
  displayed: true,
  webExtensionRunningEnabled: false,
};

function testIdleUnloadMs(): void {
  assertEquals(
    idleUnloadMs(baseConfig),
    0,
    "configs saved before the setting keep panels loaded",
  );
  assertEquals(
    idleUnloadMs({
      ...baseConfig,
      idleUnloadMinutes: DEFAULT_IDLE_UNLOAD_MINUTES,
    }),
    DEFAULT_IDLE_UNLOAD_MINUTES * 60_000,
    "new profiles get the default",
  );
  assertEquals(idleUnloadMs({ ...baseConfig, idleUnloadMinutes: 0 }), 0, "off");
  assertEquals(
    idleUnloadMs({ ...baseConfig, idleUnloadMinutes: 5 }),
    300_000,
    "minutes to ms",
  );
  assertEquals(
    idleUnloadMs({ ...baseConfig, idleUnloadMinutes: -3 }),
    0,
    "negative is off",
  );
}

function testMayUnloadInBackground(): void {
  assert(mayUnloadInBackground(panel("a"), "b"), "hidden web panel unloads");
  assert(!mayUnloadInBackground(panel("a"), "a"), "shown panel stays");
  assert(
    !mayUnloadInBackground(panel("a", { keepAlive: true }), null),
    "kept panel stays",
  );
  assert(
    !mayUnloadInBackground(panel("a", { type: "static" }), null),
    "built-in panels are cheap and stay",
  );
  assert(!mayUnloadInBackground(undefined, null), "deleted panel is ignored");
}

function testPanelsToPreload(): void {
  const panels = [
    panel("kept-used", { keepAlive: true }),
    panel("kept-unused", { keepAlive: true }),
    panel("plain-used"),
    panel("kept-loaded", { keepAlive: true }),
  ];
  const result = panelsToPreload(
    panels,
    new Set(["kept-used", "plain-used", "kept-loaded"]),
    new Set(["kept-loaded"]),
  );
  assertEquals(
    result.map((p) => p.id).join(","),
    "kept-used",
    "only kept, used, not yet loaded panels",
  );
}

function testOpenedPanels(): void {
  assertEquals(parseOpenedPanels('["a", 3, "b"]').size, 2, "strings only");
  assertEquals(parseOpenedPanels("nope").size, 0, "bad JSON");
  const remembered = rememberOpenedPanel(
    new Set(["gone", "a"]),
    "b",
    [panel("a"), panel("b")],
  );
  assertEquals(remembered.join(","), "a,b", "drops deleted panels, adds new");
}

function testChatPresetsKeepRunning(): void {
  const kept = socialPresetPanels().filter((p) => p.keepAlive).map((p) => p.id);
  assertEquals(
    kept.join(","),
    "social-messenger,social-zalo,social-whatsapp,social-gmail,social-slack,social-telegram",
    "chat apps and mail keep running; feeds do not",
  );
}

function testMemoryPressureKinds(): void {
  assert(unloadsOnMemoryPressure("low-memory"), "real low memory unloads");
  assert(
    unloadsOnMemoryPressure("low-memory-ongoing"),
    "ongoing low memory unloads",
  );
  assert(
    !unloadsOnMemoryPressure("heap-minimize"),
    "idle reclaim and about:memory minimize must not unload apps",
  );
  assert(!unloadsOnMemoryPressure("low-memory-no-forward"), "unknown kinds");
  assert(!unloadsOnMemoryPressure(null), "no data");
}

function testPanelInView(): void {
  const shown = { selectedId: "a", sidebarVisible: true, windowHidden: false };
  assert(isPanelInView("a", shown), "selected panel in a visible sidebar");
  assert(!isPanelInView("b", shown), "other panels are out of view");
  assert(
    !isPanelInView("a", { ...shown, sidebarVisible: false }),
    "closed or retracted sidebar hides the panel",
  );
  assert(
    !isPanelInView("a", { ...shown, windowHidden: true }),
    "minimized or occluded window hides the panel",
  );
  assert(
    !isPanelInView("a", { ...shown, selectedId: null }),
    "nothing selected",
  );
}

function testPreloadWaitsForIdle(): void {
  assert(
    PRELOAD_IDLE_TIMEOUT_MS >= 5_000 && PRELOAD_IDLE_TIMEOUT_MS <= 30_000,
    "a busy browser still preloads chat apps within half a minute",
  );
}

export function runAllTests(): void {
  const tests: TestCase[] = [
    { name: "idle unload delay", fn: testIdleUnloadMs },
    { name: "may unload in background", fn: testMayUnloadInBackground },
    { name: "panels to preload", fn: testPanelsToPreload },
    { name: "opened panels", fn: testOpenedPanels },
    { name: "chat presets keep running", fn: testChatPresetsKeepRunning },
    { name: "memory pressure kinds", fn: testMemoryPressureKinds },
    { name: "panel in view", fn: testPanelInView },
    { name: "preload waits for idle", fn: testPreloadWaitsForIdle },
  ];
  const failures: string[] = [];
  for (const test of tests) {
    try {
      test.fn();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${test.name}: ${message}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`panelLifecycle.test.ts failures: ${failures.join(" | ")}`);
  }
}
