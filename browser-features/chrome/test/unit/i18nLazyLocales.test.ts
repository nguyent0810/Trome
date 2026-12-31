// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

// Browser-chrome strings bundle vi-VN and en-US eagerly; every other locale is
// a chunk fetched when the window switches to it (i18n/locale-catalog.ts).
// These tests switch the test window's i18next to lazy locales and back.

import i18next from "i18next";
import { changeLocale, isSupportedLocale } from "#i18n/config.ts";
import enUS from "#i18n/en-US/browser-chrome.json" with { type: "json" };
import jaJP from "#i18n/ja-JP/browser-chrome.json" with { type: "json" };
import deDE from "#i18n/de-DE/browser-chrome.json" with { type: "json" };
import { assert, assertEquals, runTests } from "../utils/test_harness.ts";

const NS = "browser-chrome";

/** First dotted key whose value differs between two locale files. */
function differingKey(a: unknown, b: unknown, prefix = ""): string | null {
  if (!a || typeof a !== "object" || !b || typeof b !== "object") return null;
  for (const [k, v] of Object.entries(a)) {
    const other = (b as Record<string, unknown>)[k];
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") {
      if (typeof other === "string" && other !== v && !v.includes("{{")) {
        return key;
      }
    } else {
      const nested = differingKey(v, other, key);
      if (nested) return nested;
    }
  }
  return null;
}

function valueAt(json: unknown, key: string): unknown {
  return key.split(".").reduce<unknown>(
    (
      o,
      k,
    ) => (o && typeof o === "object"
      ? (o as Record<string, unknown>)[k]
      : undefined),
    json,
  );
}

async function withLocaleRestored(fn: () => Promise<void>): Promise<void> {
  const original = i18next.language;
  try {
    await fn();
  } finally {
    await changeLocale(original);
  }
}

function testEagerLocalesNeedNoFetch(): void {
  assert(i18next.isInitialized, "i18next is initialized");
  assert(i18next.hasResourceBundle("vi-VN", NS), "vi-VN is bundled eagerly");
  assert(i18next.hasResourceBundle("en-US", NS), "en-US is bundled eagerly");
  for (const l of ["vi-VN", "en-US", "ja-JP", "de-DE", "zh-TW"]) {
    assert(isSupportedLocale(l), `${l} is still supported`);
  }
  assert(!isSupportedLocale("xx-XX"), "unknown locales are not supported");
  // Nothing else in the suite loads de-DE, so it must still be absent here:
  // if every locale were eager again, this would fail. (ja-JP is not checked
  // because other chrome tests load it on purpose before this file runs.)
  assert(
    !i18next.hasResourceBundle("de-DE", NS),
    "de-DE is not in memory until something asks for it",
  );
}

async function testSwitchToLazyLocaleLoadsIt(): Promise<void> {
  const key = differingKey(jaJP, enUS);
  assert(key !== null, "ja-JP and en-US differ somewhere");
  await withLocaleRestored(async () => {
    await changeLocale("ja-JP");
    assertEquals(i18next.language, "ja-JP", "language is ja-JP");
    assert(i18next.hasResourceBundle("ja-JP", NS), "ja-JP chunk was loaded");
    assertEquals(i18next.t(key!), valueAt(jaJP, key!), `t(${key}) is Japanese`);
  });
}

async function testSwitchBackToVietnamese(): Promise<void> {
  await withLocaleRestored(async () => {
    await changeLocale("de-DE");
    assertEquals(i18next.language, "de-DE", "language is de-DE");
    const key = differingKey(deDE, enUS);
    assert(key !== null, "de-DE and en-US differ somewhere");
    assertEquals(i18next.t(key!), valueAt(deDE, key!), `t(${key}) is German`);

    await changeLocale("vi-VN");
    assertEquals(i18next.language, "vi-VN", "language is back to vi-VN");
    const viValue = i18next.getResource("vi-VN", NS, key!);
    if (typeof viValue === "string") {
      assertEquals(i18next.t(key!), viValue, "strings follow the switch back");
    }
  });
}

async function testLastSwitchWinsOverSlowerLazyLoad(): Promise<void> {
  // ja-JP-mac is a lazy chunk nothing else loads, so its fetch is still in
  // flight when the eager vi-VN switch completes; the late chunk must not
  // win.
  await withLocaleRestored(async () => {
    await changeLocale("en-US");
    const slow = changeLocale("ja-JP-mac");
    await changeLocale("vi-VN");
    await slow;
    assertEquals(i18next.language, "vi-VN", "the last requested locale wins");
    assert(
      i18next.hasResourceBundle("ja-JP-mac", NS),
      "the superseded chunk still loaded (and is cached for later)",
    );
  });
}

async function testFallbackChainIsLoaded(): Promise<void> {
  // ja-JP-x-kansai falls back to ja-JP (its _meta.toml), so both chunks load.
  await withLocaleRestored(async () => {
    await changeLocale("ja-JP-x-kansai");
    assert(i18next.hasResourceBundle("ja-JP-x-kansai", NS), "kansai loaded");
    assert(i18next.hasResourceBundle("ja-JP", NS), "its fallback ja-JP loaded");
  });
}

export async function runAllTests(): Promise<void> {
  await runTests("i18nLazyLocales.test.ts", [
    { name: "eager locales need no fetch", fn: testEagerLocalesNeedNoFetch },
    {
      name: "switching to a lazy locale loads its chunk",
      fn: testSwitchToLazyLocaleLoadsIt,
    },
    {
      name: "switching to another lazy locale and back to vi-VN",
      fn: testSwitchBackToVietnamese,
    },
    {
      name: "the last switch wins over a slower lazy load",
      fn: testLastSwitchWinsOverSlowerLazyLoad,
    },
    {
      name: "a lazy locale's fallback chain is loaded too",
      fn: testFallbackChainIsLoaded,
    },
  ]);
}
