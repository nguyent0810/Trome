// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../chrome/test/utils/test_harness.ts";
import {
  experimentsNeedStartup,
  shouldTurnOffAutoEnabledWebApps,
} from "./startup-gates.ts";

function testAutoEnabledWebAppsWithoutAppsTurnOff(): void {
  assertEquals(
    shouldTurnOffAutoEnabledWebApps({
      hasUserValue: true,
      value: true,
      storeBytes: 0,
    }),
    true,
    "no store: the stored true was Floorp's first-run default",
  );
  assertEquals(
    shouldTurnOffAutoEnabledWebApps({
      hasUserValue: true,
      value: true,
      storeBytes: 2,
    }),
    true,
    "an empty store ({}) has no app either",
  );
}

function testInstalledWebAppsStayOn(): void {
  assertEquals(
    shouldTurnOffAutoEnabledWebApps({
      hasUserValue: true,
      value: true,
      storeBytes: 412,
    }),
    false,
    "someone with an installed web app keeps web apps on",
  );
  assertEquals(
    shouldTurnOffAutoEnabledWebApps({
      hasUserValue: true,
      value: false,
      storeBytes: 0,
    }),
    false,
    "an explicit off is left alone",
  );
  assertEquals(
    shouldTurnOffAutoEnabledWebApps({
      hasUserValue: false,
      value: false,
      storeBytes: 0,
    }),
    false,
    "nothing to clear on a new profile",
  );
}

function testExperimentsStartOnlyWhenNeeded(): void {
  const off = {
    enabled: false,
    manifestOverride: false,
    hasCachedAssignments: false,
  };
  assertEquals(experimentsNeedStartup(off), false, "Trome default: skipped");
  assertEquals(
    experimentsNeedStartup({ ...off, enabled: true }),
    true,
    "opted in",
  );
  assertEquals(
    experimentsNeedStartup({ ...off, manifestOverride: true }),
    true,
    "a test manifest",
  );
  assertEquals(
    experimentsNeedStartup({ ...off, hasCachedAssignments: true }),
    true,
    "an upgraded Floorp profile still clears its old assignments once",
  );
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    {
      name: "auto-enabled web apps without apps turn off",
      fn: testAutoEnabledWebAppsWithoutAppsTurnOff,
    },
    { name: "installed web apps stay on", fn: testInstalledWebAppsStayOn },
    {
      name: "experiments start only when needed",
      fn: testExperimentsStartOnlyWhenNeeded,
    },
  ];
  await runTests("startup-gates.test.ts", tests);
}
