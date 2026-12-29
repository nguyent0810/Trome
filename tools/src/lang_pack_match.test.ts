// SPDX-License-Identifier: MPL-2.0

import { assertEquals } from "@std/assert";
import {
  findRequestedLangPack,
  isRequestedLocaleAvailable,
  localesForTromeStrings,
} from "../../browser-features/modules/modules/i18n/lang-pack-match.ts";

const packs = [
  { target_locale: "ja" },
  { target_locale: "pt-BR" },
  { target_locale: "pt-PT" },
];

Deno.test("matches a Japanese language pack after upgrading an existing profile", () => {
  assertEquals(findRequestedLangPack(packs, "ja"), packs[0]);
  assertEquals(findRequestedLangPack(packs, "ja-JP"), packs[0]);
  assertEquals(findRequestedLangPack(packs, "JA_jp,en-US"), packs[0]);
});

Deno.test("does not substitute an unrelated regional language pack", () => {
  assertEquals(findRequestedLangPack(packs, "pt-BR"), packs[1]);
  assertEquals(findRequestedLangPack(packs, "pt-PT"), packs[2]);
  assertEquals(findRequestedLangPack(packs, "pt-AO"), null);
  assertEquals(findRequestedLangPack(null, "ja"), null);
});

Deno.test("prefers a matching region when the request includes a script", () => {
  const chinesePacks = [
    { target_locale: "zh" },
    { target_locale: "zh-CN" },
    { target_locale: "zh-TW" },
  ];
  assertEquals(
    findRequestedLangPack(chinesePacks, "zh-Hant-TW"),
    chinesePacks[2],
  );
  assertEquals(
    findRequestedLangPack(chinesePacks, "zh-Hans-CN"),
    chinesePacks[1],
  );
  assertEquals(
    findRequestedLangPack(chinesePacks, "zh-Hant-HK"),
    chinesePacks[0],
  );
});

Deno.test("skips the AMO lookup once the requested locale is available", () => {
  assertEquals(isRequestedLocaleAvailable("vi,en-US", ["en-US", "vi"]), true);
  assertEquals(isRequestedLocaleAvailable("ja-JP", ["en-US", "ja"]), true);
  assertEquals(isRequestedLocaleAvailable("vi,en-US", ["en-US"]), false);
  assertEquals(isRequestedLocaleAvailable("pt-AO", ["pt-BR"]), false);
  assertEquals(isRequestedLocaleAvailable("", ["en-US"]), false);
});

Deno.test("Trome strings follow the requested locale before its pack arrives", () => {
  // Offline first run: vi requested, Firefox still negotiates en-US.
  assertEquals(localesForTromeStrings("vi,en-US", ["en-US"]), ["vi", "en-US"]);
  // Once the pack is installed the negotiated app locales are used as is.
  assertEquals(localesForTromeStrings("vi,en-US", ["vi", "en-US"]), [
    "vi",
    "en-US",
  ]);
  assertEquals(localesForTromeStrings("ja-JP", ["ja", "en-US"]), [
    "ja",
    "en-US",
  ]);
  // No explicit request: unchanged.
  assertEquals(localesForTromeStrings(null, ["en-US"]), ["en-US"]);
});
