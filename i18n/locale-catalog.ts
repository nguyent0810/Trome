// SPDX-License-Identifier: MPL-2.0

/**
 * Which browser-chrome locales are bundled eagerly and which are fetched on
 * demand. Every chrome window (and every nested web-panel window) evaluates
 * the chrome bundle, so eager JSON is paid once per window. Trome ships
 * vi-VN and en-US eagerly; the other locales are separate chunks that load
 * only when the app locale (or its fallback chain) needs them.
 *
 * Pure: no Gecko, no i18next. config.ts wires it to Vite globs and i18next.
 */

/** JSON namespace data for one locale. */
export type LocaleNamespaces = Record<string, object>;
/** i18next-style resources: locale -> namespace -> data. */
export type LocaleResources = Record<string, LocaleNamespaces>;
/** Receives each lazily loaded bundle (i18next.addResourceBundle). */
export type BundleSink = (
  locale: string,
  namespace: string,
  data: object,
) => void;

export interface LocaleCatalogInput {
  /** `import.meta.glob(..., { eager: true, import: "default" })` result. */
  eager: Record<string, unknown>;
  /** `import.meta.glob(..., { import: "default" })` result. */
  lazy: Record<string, () => Promise<unknown>>;
  /** locale -> fallback locales, from each locale's `_meta.toml`. */
  fallback: Record<string, string | string[]>;
}

export interface LocaleCatalog {
  /** Eager locales, ready to pass to `i18next.init({ resources })`. */
  readonly initialResources: LocaleResources;
  /** Bundled at all (eager or lazy). */
  isSupported(locale: string): boolean;
  /** Its strings are in memory. */
  isLoaded(locale: string): boolean;
  /** Something in the locale's fallback chain still has to be fetched. */
  needsLoad(locale: string): boolean;
  /** Fetch the locale and its fallback chain; each bundle goes to `sink`. */
  load(locale: string, sink: BundleSink): Promise<void>;
}

const MODULE_PATH = /^\.\/([^/]+)\/([^/]+)\.json$/;

export function parseLocaleModulePath(
  path: string,
): { locale: string; namespace: string } | null {
  const m = MODULE_PATH.exec(path);
  return m ? { locale: m[1], namespace: m[2] } : null;
}

/** The locale followed by its transitive fallbacks, deduplicated. */
export function localeLoadOrder(
  locale: string,
  fallback: Record<string, string | string[]>,
): string[] {
  const order: string[] = [];
  const queue = [locale];
  while (queue.length) {
    const next = queue.shift()!;
    if (order.includes(next)) continue;
    order.push(next);
    const fb = fallback[next];
    if (fb) queue.push(...(Array.isArray(fb) ? fb : [fb]));
  }
  return order;
}

export function createLocaleCatalog(input: LocaleCatalogInput): LocaleCatalog {
  const initialResources: LocaleResources = {};
  for (const [path, data] of Object.entries(input.eager)) {
    const parsed = parseLocaleModulePath(path);
    if (!parsed) continue;
    (initialResources[parsed.locale] ??= {})[parsed.namespace] = data as object;
  }

  const lazyByLocale = new Map<
    string,
    Array<[string, () => Promise<unknown>]>
  >();
  for (const [path, load] of Object.entries(input.lazy)) {
    const parsed = parseLocaleModulePath(path);
    if (!parsed || Object.hasOwn(initialResources, parsed.locale)) continue;
    let list = lazyByLocale.get(parsed.locale);
    if (!list) lazyByLocale.set(parsed.locale, list = []);
    list.push([parsed.namespace, load]);
  }

  const loaded = new Set(Object.keys(initialResources));
  const inflight = new Map<string, Promise<void>>();

  const pending = (locale: string) =>
    localeLoadOrder(locale, input.fallback).filter((l) =>
      !loaded.has(l) && lazyByLocale.has(l)
    );

  const loadOne = (locale: string, sink: BundleSink): Promise<void> => {
    let p = inflight.get(locale);
    if (p) return p;
    p = Promise.all(
      lazyByLocale.get(locale)!.map(async ([ns, load]) =>
        [ns, (await load()) as object] as const
      ),
    ).then((bundles) => {
      for (const [ns, data] of bundles) sink(locale, ns, data);
      loaded.add(locale);
    }).finally(() => inflight.delete(locale));
    inflight.set(locale, p);
    return p;
  };

  return {
    initialResources,
    isSupported: (locale) => loaded.has(locale) || lazyByLocale.has(locale),
    isLoaded: (locale) => loaded.has(locale),
    needsLoad: (locale) => pending(locale).length > 0,
    async load(locale, sink) {
      await Promise.all(pending(locale).map((l) => loadOne(l, sink)));
    },
  };
}
