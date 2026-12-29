// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  runTests,
} from "../../../../chrome/test/utils/test_harness.ts";
import {
  langPackCheckKey,
  negotiateFromList,
  shouldCheckLangPack,
  shouldRecordLangPackCheck,
} from "../lang-pack-match.ts";

const AMO = [
  { target_locale: "vi" },
  { target_locale: "ja" },
  { target_locale: "es-ES" },
];

export async function runAllTests(): Promise<void> {
  await runTests("langPackCheck.test.ts", [
    {
      name: "offline negotiation fails and is not recorded",
      fn() {
        const outcome = negotiateFromList(null, "vi-VN");
        assertEquals(outcome.kind, "failed", "AMO list unavailable");
        assertEquals(
          shouldRecordLangPackCheck(outcome.kind),
          false,
          "the check is retried on the next start",
        );
      },
    },
    {
      name: "a matching pack is installed and the check recorded",
      fn() {
        const outcome = negotiateFromList(AMO, "vi-VN");
        assertEquals(outcome.kind, "install", "vi pack for vi-VN");
        assertEquals(
          outcome.kind === "install" ? outcome.pack.target_locale : "",
          "vi",
          "language match",
        );
        assertEquals(shouldRecordLangPackCheck("installed"), true, "recorded");
      },
    },
    {
      name: "a locale with no pack is recorded as done",
      fn() {
        const outcome = negotiateFromList(AMO, "sw-KE");
        assertEquals(outcome.kind, "no-pack", "AMO has no Swahili pack");
        assertEquals(shouldRecordLangPackCheck(outcome.kind), true, "recorded");
      },
    },
    {
      name: "a regional system locale falls back to a sibling region",
      fn() {
        const outcome = negotiateFromList(AMO, "es-CL");
        assertEquals(
          outcome.kind === "install" ? outcome.pack.target_locale : outcome.kind,
          "es-ES",
          "same rule as LangPackMatcher",
        );
      },
    },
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
