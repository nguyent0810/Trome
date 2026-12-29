// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  runTests,
} from "../../../../chrome/test/utils/test_harness.ts";
import { langPackCheckKey, shouldCheckLangPack } from "../lang-pack-match.ts";

export async function runAllTests(): Promise<void> {
  await runTests("langPackCheck.test.ts", [
    {
      name: "first start checks for a language pack",
      fn() {
        const key = langPackCheckKey("157.0", ["vi", "en-US"]);
        assertEquals(shouldCheckLangPack("", key), true, "no previous check");
      },
    },
    {
      name: "a later start with the same version and locales skips the check",
      fn() {
        const key = langPackCheckKey("157.0", ["vi", "en-US"]);
        assertEquals(
          shouldCheckLangPack(langPackCheckKey("157.0", ["vi", "en-US"]), key),
          false,
          "nothing changed since the last completed check",
        );
      },
    },
    {
      name: "an update or a locale change checks again",
      fn() {
        const last = langPackCheckKey("157.0", ["vi", "en-US"]);
        assertEquals(
          shouldCheckLangPack(
            last,
            langPackCheckKey("157.0.1", ["vi", "en-US"]),
          ),
          true,
          "app version changed",
        );
        assertEquals(
          shouldCheckLangPack(last, langPackCheckKey("157.0", ["ja", "en-US"])),
          true,
          "requested locale changed",
        );
      },
    },
  ]);
}
