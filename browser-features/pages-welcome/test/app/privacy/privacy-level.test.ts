// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser
import {
  pendingPrivacyWrites,
  PRIVACY_LEVELS,
  privacyLevelFromPrefs,
  privacyPrefWrites,
} from "../../../src/app/privacy/privacy-level.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../../chrome/test/utils/test_harness.ts";

const tests: TestCase[] = [
  {
    name: "Firefox categories map to Trome privacy levels",
    fn: () => {
      assertEquals(privacyLevelFromPrefs("standard"), "standard", "standard");
      assertEquals(privacyLevelFromPrefs("strict"), "strict", "strict");
      assertEquals(privacyLevelFromPrefs(null), "standard", "unset");
      assertEquals(privacyLevelFromPrefs("custom"), "custom", "custom");
      assertEquals(privacyLevelFromPrefs("bogus"), "standard", "unknown");
    },
  },
  {
    name: "Strict blocks trackers and turns on Global Privacy Control",
    fn: () => {
      assertEquals(
        JSON.stringify(privacyPrefWrites("strict")),
        JSON.stringify({ category: "strict", globalPrivacyControl: true }),
        "strict writes",
      );
    },
  },
  {
    name: "Standard leaves the user's Global Privacy Control untouched",
    fn: () => {
      const writes = privacyPrefWrites("standard");
      assertEquals(writes.category, "standard", "standard category");
      assertEquals(
        "globalPrivacyControl" in writes,
        false,
        "standard must not write GPC",
      );
    },
  },
  {
    name: "Setup applies only a draft that differs from the current level",
    fn: () => {
      assertEquals(pendingPrivacyWrites("standard", null), null, "no draft");
      assertEquals(
        pendingPrivacyWrites("strict", "strict"),
        null,
        "unchanged strict",
      );
      assertEquals(
        pendingPrivacyWrites("standard", "standard"),
        null,
        "unchanged standard",
      );
      assertEquals(
        JSON.stringify(pendingPrivacyWrites("standard", "strict")),
        JSON.stringify(privacyPrefWrites("strict")),
        "standard to strict",
      );
      assertEquals(
        JSON.stringify(pendingPrivacyWrites("custom", "standard")),
        JSON.stringify(privacyPrefWrites("standard")),
        "custom replaced by an explicit choice",
      );
    },
  },
  {
    name: "Every selectable level round-trips through its category",
    fn: () => {
      for (const level of PRIVACY_LEVELS) {
        assertEquals(
          privacyLevelFromPrefs(privacyPrefWrites(level).category),
          level,
          `${level} round trip`,
        );
      }
    },
  },
];
export async function runAllTests(): Promise<void> {
  await runTests("privacy-level.test.ts", tests);
}
