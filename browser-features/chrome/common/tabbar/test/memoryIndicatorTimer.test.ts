// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * The memory line costs nothing while nobody can see it: with the tab column
 * collapsed or the pref off, no timer is armed.
 */

import {
  MEMORY_INDICATOR_PREF,
  TabMemoryIndicator,
} from "../memory-indicator/index.ts";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

type Internals = { timer: unknown; mounted: boolean };

function internals(indicator: TabMemoryIndicator): Internals {
  return indicator as unknown as Internals;
}

/** MutationObserver callbacks run as microtasks. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Re-mounts the window's own indicator after the test touched the DOM. */
function remountWindowIndicator(hadValue: boolean, value: boolean): void {
  Services.prefs.setBoolPref(MEMORY_INDICATOR_PREF, false);
  if (hadValue) {
    Services.prefs.setBoolPref(MEMORY_INDICATOR_PREF, value);
  } else {
    Services.prefs.clearUserPref(MEMORY_INDICATOR_PREF);
  }
}

async function testNoTimerWhileCollapsed(): Promise<void> {
  const sidebarMain = document.querySelector("sidebar-main");
  if (!sidebarMain || !Services.prefs.getBoolPref("sidebar.verticalTabs")) {
    console.warn("[memoryIndicatorTimer] no vertical tab column; skipped");
    return;
  }
  const hadValue = Services.prefs.prefHasUserValue(MEMORY_INDICATOR_PREF);
  const value = Services.prefs.getBoolPref(MEMORY_INDICATOR_PREF, true);
  const wasExpanded = sidebarMain.hasAttribute("expanded");
  Services.prefs.setBoolPref(MEMORY_INDICATOR_PREF, true);
  const indicator = new TabMemoryIndicator();
  try {
    assert(internals(indicator).mounted, "mounted with vertical tabs on");

    sidebarMain.removeAttribute("expanded");
    await flush();
    assertEquals(internals(indicator).timer, null, "collapsed: no timer");

    sidebarMain.setAttribute("expanded", "");
    await flush();
    if (Services.focus.activeWindow === (window as unknown)) {
      assert(
        internals(indicator).timer !== null,
        "open and in front: the next reading is armed",
      );
    }

    Services.prefs.setBoolPref(MEMORY_INDICATOR_PREF, false);
    assertEquals(internals(indicator).timer, null, "pref off: no timer");
    assertEquals(internals(indicator).mounted, false, "pref off: unmounted");
  } finally {
    indicator.dispose();
    sidebarMain.toggleAttribute("expanded", wasExpanded);
    remountWindowIndicator(hadValue, value);
  }
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    {
      name: "no timer while the column is collapsed or the pref is off",
      fn: testNoTimerWhileCollapsed,
    },
  ];
  await runTests("memoryIndicatorTimer.test.ts", tests);
}
