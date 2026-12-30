// SPDX-License-Identifier: MPL-2.0

import { assert, assertEquals } from "@std/assert";
import {
  createLocaleCatalog,
  localeLoadOrder,
  parseLocaleModulePath,
} from "../../i18n/locale-catalog.ts";

Deno.test("parses ./<locale>/<namespace>.json glob keys", () => {
  assertEquals(parseLocaleModulePath("./vi-VN/browser-chrome.json"), {
    locale: "vi-VN",
    namespace: "browser-chrome",
  });
  assertEquals(parseLocaleModulePath("./ja-JP-x-kansai/default.json"), {
    locale: "ja-JP-x-kansai",
    namespace: "default",
  });
  assertEquals(parseLocaleModulePath("./vi-VN/_meta.toml"), null);
  assertEquals(parseLocaleModulePath("vi-VN.json"), null);
});

Deno.test("load order follows the fallback chain without loops", () => {
  const fallback = {
    "ja-JP-x-kansai": ["ja-JP"],
    "ja-JP": ["en-US"],
    "en-US": ["dev"],
    "loop-a": ["loop-b"],
    "loop-b": ["loop-a"],
  };
  assertEquals(localeLoadOrder("ja-JP-x-kansai", fallback), [
    "ja-JP-x-kansai",
    "ja-JP",
    "en-US",
    "dev",
  ]);
  assertEquals(localeLoadOrder("loop-a", fallback), ["loop-a", "loop-b"]);
  assertEquals(localeLoadOrder("fr-FR", fallback), ["fr-FR"]);
});

function fixture() {
  const calls: string[] = [];
  const lazyJson = (locale: string, ns: string) => () => {
    calls.push(`${locale}/${ns}`);
    return Promise.resolve({ hello: `${locale}:${ns}` });
  };
  const catalog = createLocaleCatalog({
    eager: {
      "./vi-VN/browser-chrome.json": { hello: "xin chào" },
      "./vi-VN/default.json": {},
      "./en-US/browser-chrome.json": { hello: "hello" },
    },
    lazy: {
      "./ja-JP/browser-chrome.json": lazyJson("ja-JP", "browser-chrome"),
      "./ja-JP/default.json": lazyJson("ja-JP", "default"),
      "./ja-JP-x-kansai/browser-chrome.json": lazyJson(
        "ja-JP-x-kansai",
        "browser-chrome",
      ),
      "./de-DE/browser-chrome.json": lazyJson("de-DE", "browser-chrome"),
    },
    fallback: {
      "vi-VN": ["en-US"],
      "ja-JP": ["en-US"],
      "ja-JP-x-kansai": ["ja-JP"],
    },
  });
  return { catalog, calls };
}

Deno.test("only the eager locales are in the initial resources", () => {
  const { catalog, calls } = fixture();
  assertEquals(Object.keys(catalog.initialResources).sort(), [
    "en-US",
    "vi-VN",
  ]);
  assertEquals(catalog.initialResources["vi-VN"]["browser-chrome"], {
    hello: "xin chào",
  });
  assertEquals(calls, [], "nothing lazy is fetched up front");
});

Deno.test("every bundled locale is supported, eager or lazy", () => {
  const { catalog } = fixture();
  for (const l of ["vi-VN", "en-US", "ja-JP", "ja-JP-x-kansai", "de-DE"]) {
    assert(catalog.isSupported(l), l);
  }
  assert(!catalog.isSupported("xx-XX"));
  assert(catalog.isLoaded("vi-VN"));
  assert(!catalog.isLoaded("ja-JP"));
});

Deno.test("eager locales need no load", () => {
  const { catalog } = fixture();
  assertEquals(catalog.needsLoad("vi-VN"), false);
  assertEquals(catalog.needsLoad("en-US"), false);
  assertEquals(catalog.needsLoad("xx-XX"), false);
  assertEquals(catalog.needsLoad("ja-JP"), true);
});

Deno.test("loading a locale also loads its fallback chain, once", async () => {
  const { catalog, calls } = fixture();
  const added: string[] = [];
  const sink = (locale: string, ns: string, data: object) => {
    added.push(`${locale}/${ns}=${JSON.stringify(data)}`);
  };
  await Promise.all([
    catalog.load("ja-JP-x-kansai", sink),
    catalog.load("ja-JP-x-kansai", sink),
  ]);
  assertEquals(calls.sort(), [
    "ja-JP-x-kansai/browser-chrome",
    "ja-JP/browser-chrome",
    "ja-JP/default",
  ]);
  assertEquals(added.length, 3);
  assert(catalog.isLoaded("ja-JP"));
  assert(catalog.isLoaded("ja-JP-x-kansai"));
  assertEquals(catalog.needsLoad("ja-JP-x-kansai"), false);

  await catalog.load("ja-JP", sink);
  assertEquals(calls.length, 3, "already-loaded locales are not refetched");
});

Deno.test("a failed load can be retried", async () => {
  let attempts = 0;
  const catalog = createLocaleCatalog({
    eager: {},
    lazy: {
      "./de-DE/browser-chrome.json": () => {
        attempts++;
        return attempts === 1
          ? Promise.reject(new Error("offline"))
          : Promise.resolve({ a: "b" });
      },
    },
    fallback: {},
  });
  let failed = false;
  try {
    await catalog.load("de-DE", () => {});
  } catch {
    failed = true;
  }
  assert(failed);
  assert(!catalog.isLoaded("de-DE"));
  await catalog.load("de-DE", () => {});
  assert(catalog.isLoaded("de-DE"));
  assertEquals(attempts, 2);
});

Deno.test("the real i18n tree splits into vi-VN/en-US eager and lazy rest", async () => {
  const root = new URL("../../i18n/", import.meta.url);
  const locales: string[] = [];
  for await (const e of Deno.readDir(root)) {
    if (!e.isDirectory) continue;
    try {
      await Deno.stat(new URL(`${e.name}/_meta.toml`, root));
      locales.push(e.name);
    } catch { /* not a locale */ }
  }
  assert(locales.includes("vi-VN") && locales.includes("en-US"));
  assert(locales.length > 10, "the tree still ships the other locales");

  const config = await Deno.readTextFile(new URL("config.ts", root));
  assert(
    config.includes('"./vi-VN/*.json", "./en-US/*.json"'),
    "config.ts eagerly globs exactly vi-VN and en-US",
  );
  assert(
    config.includes('"!./vi-VN/*.json", "!./en-US/*.json"'),
    "config.ts excludes the eager locales from the lazy glob",
  );
  assert(
    !/glob\("\.\/\*\/\*\.json",\s*\{\s*eager:\s*true/.test(config),
    "config.ts no longer eagerly imports every locale",
  );
});
