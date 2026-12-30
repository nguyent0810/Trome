// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  isQuietSingleSpace,
  pickWorkContainer,
  shouldOfferWorkSpace,
} from "../utils/two-spaces.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

function testSwitcherHiddenWithOneSpace(): void {
  assertEquals(isQuietSingleSpace(1, 0), true, "one space, nothing archived: may hide");
  assertEquals(isQuietSingleSpace(0, 0), true, "no data yet: may hide");
  assertEquals(isQuietSingleSpace(1, 2), false, "archived spaces: keep Restore reachable");
  assertEquals(isQuietSingleSpace(2, 0), false, "two spaces: shown");
  assertEquals(isQuietSingleSpace(5, 0), false, "existing users with many keep it");
}

function testOfferOnlyWhileOneSpace(): void {
  assertEquals(shouldOfferWorkSpace(1), true, "offer the second space");
  assertEquals(shouldOfferWorkSpace(2), false, "already two");
  assertEquals(shouldOfferWorkSpace(0), false, "not initialised");
}

function testPickWorkContainer(): void {
  const firefoxDefaults = [
    { userContextId: 1, l10nId: "user-context-personal" },
    { userContextId: 2, l10nId: "user-context-work" },
    { userContextId: 3, l10nId: "user-context-banking" },
  ];
  assertEquals(pickWorkContainer(firefoxDefaults), 2, "Firefox's Work container");
  assertEquals(
    pickWorkContainer([
      { userContextId: 7, name: "Zalo 2" },
      { userContextId: 9, name: "Công việc" },
    ]),
    9,
    "Vietnamese name",
  );
  assertEquals(
    pickWorkContainer([{ userContextId: 4, name: "  work " }]),
    4,
    "English name, any case",
  );
  assertEquals(
    pickWorkContainer([{ userContextId: 5, name: "Work" }], 5),
    null,
    "never the private container",
  );
  assertEquals(pickWorkContainer([{ userContextId: 1, name: "Shopping" }]), null, "none");
  // Runtime 162 returns Firefox's defaults with only icon and color.
  assertEquals(
    pickWorkContainer([
      { userContextId: 1, icon: "fingerprint" },
      { userContextId: 2, icon: "briefcase" },
    ]),
    2,
    "the briefcase container when names are missing",
  );
  assertEquals(
    pickWorkContainer([
      { userContextId: 2, icon: "briefcase", name: "Zalo 2" },
      { userContextId: 9, name: "Work" },
    ]),
    9,
    "a container named Work wins over an icon",
  );
  assertEquals(
    pickWorkContainer([{ userContextId: 6, icon: "briefcase", name: "Zalo 2" }]),
    null,
    "never an app account container, even with a briefcase",
  );
  assertEquals(
    pickWorkContainer([{ userContextId: 6, icon: "briefcase", l10nId: "user-context-shopping" }]),
    null,
    "a named Firefox default that is not Work",
  );
  assertEquals(pickWorkContainer([]), null, "no containers: caller creates one");
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "switcher hidden with one space", fn: testSwitcherHiddenWithOneSpace },
    { name: "offer Work only while one space", fn: testOfferOnlyWhileOneSpace },
    { name: "pick the Work container", fn: testPickWorkContainer },
  ];
  await runTests("twoSpaces.test.ts", tests);
}
