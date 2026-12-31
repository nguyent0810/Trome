// SPDX-License-Identifier: MPL-2.0

import { assert, assertEquals } from "@std/assert";
import * as profileManager from "../../browser-features/pages-profile-manager/src/lib/i18n/lazy-locales.ts";
import * as notes from "../../browser-features/pages-notes/src/lib/i18n/lazy-locales.ts";

type ReadResult = { error: unknown; data: unknown };

function read(
  backend: ReturnType<typeof notes.lazyLocaleBackend>,
  language: string,
): Promise<ReadResult> {
  return new Promise((resolve) => {
    // deno-lint-ignore no-explicit-any
    (backend as any).read(
      language,
      "translations",
      (error: unknown, data: unknown) => resolve({ error, data }),
    );
  });
}

for (
  const [page, mod] of [["profile-manager", profileManager], [
    "notes",
    notes,
  ]] as const
) {
  Deno.test(`${page}: locale tags come from ./locales/<tag>.json keys`, () => {
    assertEquals(mod.localeOfPath("./locales/ja-JP-mac.json"), "ja-JP-mac");
    assertEquals(mod.localeOfPath("./locales/readme.md"), null);
    assertEquals(
      mod.localesOf({ "./locales/vi-VN.json": {}, "./locales/en-US.json": {} }),
      ["vi-VN", "en-US"],
    );
  });

  Deno.test(`${page}: the backend fetches only the requested lazy locale`, async () => {
    const fetched: string[] = [];
    const backend = mod.lazyLocaleBackend({
      "./locales/ja-JP.json": () => {
        fetched.push("ja-JP");
        return Promise.resolve({ hello: "こんにちは" });
      },
      "./locales/de-DE.json": () => {
        fetched.push("de-DE");
        return Promise.resolve({ hello: "Hallo" });
      },
    });
    assertEquals(backend.type, "backend");
    assertEquals(await read(backend, "ja-JP"), {
      error: null,
      data: { hello: "こんにちは" },
    });
    assertEquals(fetched, ["ja-JP"]);
    assertEquals(await read(backend, "xx-XX"), { error: null, data: {} });
  });

  Deno.test(`${page}: a failed chunk load is reported to i18next`, async () => {
    const backend = mod.lazyLocaleBackend({
      "./locales/ja-JP.json": () => Promise.reject(new Error("offline")),
    });
    const r = await read(backend, "ja-JP");
    assert(r.error instanceof Error);
    assertEquals(r.data, null);
  });
}

Deno.test("both pages keep the same lazy-locales helper", async () => {
  const a = await Deno.readTextFile(
    new URL(
      "../../browser-features/pages-profile-manager/src/lib/i18n/lazy-locales.ts",
      import.meta.url,
    ),
  );
  const b = await Deno.readTextFile(
    new URL(
      "../../browser-features/pages-notes/src/lib/i18n/lazy-locales.ts",
      import.meta.url,
    ),
  );
  assertEquals(a, b);
});
