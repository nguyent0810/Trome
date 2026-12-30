// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * Plain about:hub (toolbar menu, about:preferences, hub menu) opens the Trome
 * page; a deep link such as about:hub#/features/performance keeps its page.
 */

import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";
import { initialSettingsRoute } from "../../src/lib/initial-route.ts";

function testEmptyHashOpensTrome(): void {
  assertEquals(initialSettingsRoute(""), "/trome", "about:hub");
  assertEquals(initialSettingsRoute("#"), "/trome", "about:hub#");
  assertEquals(initialSettingsRoute("#/"), "/trome", "about:hub#/");
  assertEquals(
    initialSettingsRoute("#nonsense"),
    "/trome",
    "a hash that is not a route",
  );
}

function testDeepLinksAreKept(): void {
  assertEquals(
    initialSettingsRoute("#/features/performance"),
    "/features/performance",
    "memory line link",
  );
  assertEquals(
    initialSettingsRoute("#/features/design"),
    "/features/design",
    "about:preferences link",
  );
  assertEquals(
    initialSettingsRoute("#/features/workspaces?setting=show-name"),
    "/features/workspaces?setting=show-name",
    "search result with a query",
  );
  assertEquals(
    initialSettingsRoute("#/overview/home"),
    "/overview/home",
    "the old home page stays reachable",
  );
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "an empty hash opens the Trome page", fn: testEmptyHashOpensTrome },
    { name: "deep links are kept", fn: testDeepLinksAreKept },
  ];
  await runTests("initialRoute.test.ts", tests);
}
