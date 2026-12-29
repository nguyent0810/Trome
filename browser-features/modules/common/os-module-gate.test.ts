// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../chrome/test/utils/test_harness.ts";
import { loadWhenAnyPrefOn, OS_MODULE_PREFS } from "./os-module-gate.ts";

function fakePrefs(initial: Record<string, boolean>) {
  const values = { ...initial };
  const observers = new Map<string, Set<() => void>>();
  return {
    values,
    port: {
      readBool: (name: string) => values[name] ?? false,
      addObserver(name: string, callback: () => void) {
        if (!observers.has(name)) observers.set(name, new Set());
        observers.get(name)!.add(callback);
      },
      removeObserver(name: string, callback: () => void) {
        observers.get(name)?.delete(callback);
      },
    },
    set(name: string, value: boolean) {
      values[name] = value;
      for (const callback of [...(observers.get(name) ?? [])]) callback();
    },
    observerCount: () =>
      [...observers.values()].reduce((sum, set) => sum + set.size, 0),
  };
}

function testLoadsAtOnceWhenAPrefIsOn(): void {
  const prefs = fakePrefs({ "floorp.mcp.enabled": true });
  let loads = 0;
  loadWhenAnyPrefOn(OS_MODULE_PREFS, prefs.port, () => loads++);
  assertEquals(loads, 1, "MCP on loads the OS modules at startup");
  assertEquals(prefs.observerCount(), 0, "nothing left to watch");
}

function testWaitsWhileAllPrefsAreOff(): void {
  const prefs = fakePrefs({});
  let loads = 0;
  loadWhenAnyPrefOn(OS_MODULE_PREFS, prefs.port, () => loads++);
  assertEquals(loads, 0, "OS and MCP off: nothing is imported");

  prefs.set("floorp.os.enabled", false);
  assertEquals(loads, 0, "a change that keeps it off does not load");

  prefs.set("floorp.os.enabled", true);
  assertEquals(loads, 1, "switching OS on at runtime loads once");
  prefs.set("floorp.mcp.enabled", true);
  assertEquals(loads, 1, "a second switch does not load again");
  assertEquals(prefs.observerCount(), 0, "observers are removed after load");
}

const tests: TestCase[] = [
  { name: "loads at once when a pref is on", fn: testLoadsAtOnceWhenAPrefIsOn },
  { name: "waits while all prefs are off", fn: testWaitsWhileAllPrefsAreOff },
];

export async function runAllTests(): Promise<void> {
  await runTests("os-module-gate.test.ts", tests);
}
