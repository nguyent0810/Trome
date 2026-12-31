// SPDX-License-Identifier: MPL-2.0

import type { BackendModule, ReadCallback, ResourceKey } from "i18next";

/**
 * Trome bundles only vi-VN and en-US translations eagerly. The other locale
 * files are separate chunks that this i18next backend fetches when
 * `changeLanguage` (or `init`) needs one. Use it with
 * `partialBundledLanguages: true` so the eager resources are not refetched.
 */

/** Locale tag of a `./locales/<tag>.json` glob key. */
export function localeOfPath(path: string): string | null {
  const m = /\/locales\/([^/]+)\.json$/.exec(path);
  return m ? m[1] : null;
}

/** Locale tags of a glob result. */
export function localesOf(glob: Record<string, unknown>): string[] {
  return Object.keys(glob).map(localeOfPath).filter((l): l is string =>
    l !== null
  );
}

/**
 * i18next backend over a lazy `import.meta.glob("./locales/*.json")`.
 * A locale that is not bundled resolves to an empty bundle, so i18next falls
 * back to `fallbackLng` at once instead of retrying.
 */
export function lazyLocaleBackend(
  lazy: Record<string, () => Promise<unknown>>,
): BackendModule {
  const byLocale = new Map<string, () => Promise<unknown>>();
  for (const [path, load] of Object.entries(lazy)) {
    const locale = localeOfPath(path);
    if (locale) byLocale.set(locale, load);
  }
  return {
    type: "backend",
    init() {},
    read(language: string, _namespace: string, callback: ReadCallback) {
      const load = byLocale.get(language);
      if (!load) {
        callback(null, {});
        return;
      }
      load().then(
        (data) => callback(null, data as ResourceKey),
        (error) => callback(error as Error, null),
      );
    },
  };
}
