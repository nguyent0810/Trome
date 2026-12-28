// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser
import {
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
    name: "Strict blocks trackers and sends Global Privacy Control",
    fn: () => {
      assertEquals(
        JSON.stringify(privacyPrefWrites("strict")),
        JSON.stringify({ category: "strict", globalPrivacyControl: true }),
        "strict writes",
      );
      assertEquals(
        JSON.stringify(privacyPrefWrites("standard")),
        JSON.stringify({ category: "standard", globalPrivacyControl: false }),
        "standard writes",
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
