// SPDX-License-Identifier: MPL-2.0

import { parse } from "@std/toml";
import { createRootHMR } from "@nora/solid-xul";
import i18next from "i18next";
import { createEffect, createSignal, onCleanup } from "solid-js";
import type { Resources } from "./default.d.ts";
import { createLocaleCatalog } from "./locale-catalog.ts";

const { I18nUtils } = ChromeUtils.importESModule(
  "resource://noraneko/modules/i18n/I18n-Utils.sys.mjs",
);

export let resources: Resources;

// Every chrome window, including each nested web-panel window, evaluates this
// module, so eager locale JSON is paid per window. Trome bundles only vi-VN and
// en-US eagerly; the other locales are separate chunks fetched on demand
// (locale-catalog.ts). Keep these two globs in sync: the host test
// tools/src/i18n_locale_catalog.test.ts checks them.
const eagerLocaleModules = import.meta.glob(
  ["./vi-VN/*.json", "./en-US/*.json"],
  { eager: true, import: "default" },
);
const lazyLocaleModules = import.meta.glob(
  ["./*/*.json", "!./vi-VN/*.json", "!./en-US/*.json"],
  { import: "default" },
);

const _meta = import.meta.glob("./*/_meta.toml", {
  eager: true,
  query: "?raw",
});
const fallbackLng: Record<string, string[]> = {};
for (const path in _meta) {
  fallbackLng[path.replaceAll("./", "").replaceAll("/_meta.toml", "")] = parse(
    (_meta[path] as { default: string }).default,
  )["fallback-language"] as string[];
}

const catalog = createLocaleCatalog({
  eager: eagerLocaleModules,
  lazy: lazyLocaleModules,
  fallback: fallbackLng,
});
const modules = catalog.initialResources;

function addBundle(lng: string, ns: string, data: object) {
  if (i18next.isInitialized) {
    i18next.addResourceBundle(lng, ns, data, true, true);
  }
  // Also keep it in `modules`, so a later initI18N (dev/HMR re-run) that
  // rebuilds the store from `modules` keeps the lazy locales already loaded.
  (modules[lng] ??= {})[ns] ??= data;
}

/**
 * Make sure `lng` and its fallback chain are in i18next. Resolves at once for
 * the eager locales. A failed fetch is logged and leaves i18next on the
 * fallback strings rather than breaking language switching.
 */
async function ensureLocale(lng: string): Promise<void> {
  if (!catalog.needsLoad(lng)) return;
  try {
    await catalog.load(lng, addBundle);
  } catch (e) {
    console.error(`[i18n] Failed to load locale ${lng}`, e);
  }
}

/**
 * Make sure `lng` (and its fallback chain) is in memory without switching.
 * For code and tests that read another locale's strings directly
 * (`getFixedT`, `getResource`, `hasResourceBundle`).
 */
export function ensureLocaleLoaded(lng: string): Promise<void> {
  return ensureLocale(lng);
}

/** Bumped by every switch; a switch whose chunk lands late is dropped. */
let switchSeq = 0;

/**
 * Load (if needed) and switch i18next to `lng`. Resolves `false` when a newer
 * switch started while this one was loading, so the last request always wins
 * (ja-JP then vi-VN must not end in Japanese when the ja chunk lands last).
 */
async function switchLanguage(lng: string): Promise<boolean> {
  const id = ++switchSeq;
  await ensureLocale(lng);
  if (id !== switchSeq) return false;
  await i18next.changeLanguage(lng);
  return id === switchSeq;
}

/**
 * Switch this window's chrome strings to `lng`, fetching its locale chunk
 * first when it is not one of the eager locales.
 */
export async function changeLocale(lng: string): Promise<void> {
  if ((await switchLanguage(lng)) && !disposed) setLang(lng);
}

// deno-lint-ignore no-explicit-any
let i18nInitializedPromise: Promise<any> | null = null;
let pendingLocale: string | null = null;
let disposed = false;
let unregisterProvider: (() => void) | undefined;

export function initI18N(
  namespace: string[],
  defaultNamespace: string,
): Promise<unknown> | undefined {
  if (disposed) return;
  const lng: string = I18nUtils.getPrimaryBrowserLocaleMapped();
  const init = () =>
    i18next.init({
      lng,
      debug: false,
      resources: modules,
      defaultNS: defaultNamespace,
      ns: namespace,
      fallbackLng: fallbackLng as unknown as import("i18next").FallbackLng,
      interpolation: {
        escapeValue: false,
        defaultVariables: {
          productName: "Floorp",
        },
      },
    });
  // vi-VN / en-US: initialise synchronously, exactly as before. Any other
  // locale: fetch its chunk (and fallbacks) first so the first paint is
  // already translated.
  const lazyStart = catalog.needsLoad(lng);
  const initialization = i18nInitializedPromise = lazyStart
    ? ensureLocale(lng).then(init)
    : init();

  initialization.then(() => {
    if (disposed || initialization !== i18nInitializedPromise) return;
    if (pendingLocale) {
      switchLanguage(pendingLocale).then(async (applied) => {
        if (!applied) return;
        if (!isSupportedLocale(pendingLocale!)) {
          await i18next.changeLanguage(fallbackLng["default"]?.[0] ?? "en-US");
          setLang(i18next.language);
          return;
        }
        setLang(pendingLocale!);
        pendingLocale = null;
      });
    } else if (lazyStart) {
      // A lazy startup locale initialises asynchronously; features may have
      // rendered with empty strings meanwhile. Re-run every i18n observer
      // (the signal does not dedupe, so this fires even if it already holds
      // this locale). The pendingLocale branch above does the same through
      // setLang(pendingLocale).
      setLang(i18next.language);
    }
    // Register a translation provider with I18nUtils so chrome scripts and
    // other contexts can call into a shared accessor instead of racing on
    // module imports. This is a best-effort registration; callers should
    // gracefully handle absence of a provider.
    try {
      const unregister = I18nUtils.registerTranslationProvider?.({
        t: i18next.t.bind(i18next),
        isInitializedPromise: initialization,
        changeLanguage: (lng: string) => {
          try {
            return switchLanguage(lng).then(() => undefined);
          } catch (e) {
            // Keep changeLanguage robust: don't allow throwing from provider
            // registration to break initialization. Log and re-throw so
            // callers can still handle the rejection if they expect it.
            try {
              console.error("Failed to change language", e);
              // deno-lint-ignore no-empty
            } catch {}
            throw e;
          }
        },
        getI18next: () => i18next,
      });
      unregisterProvider?.();
      unregisterProvider = unregister;
    } catch (e) {
      // Keep initialization robust: don't throw if registration fails.
      try {
        console.error(
          "Failed to register translation provider on I18nUtils",
          e,
        );
        // deno-lint-ignore no-empty
      } catch {}
    }
  });
  return initialization;
}
async function onLocaleChanged(newLocale: string) {
  if (!i18nInitializedPromise) {
    pendingLocale = newLocale;
    return;
  }

  await i18nInitializedPromise;
  if (disposed) return;
  if (!isSupportedLocale(newLocale)) {
    ++switchSeq; // supersede any lazy switch still loading
    await i18next.changeLanguage(fallbackLng["default"]?.[0] ?? "en-US");
    setLang(i18next.language);
    return;
  }

  if (!(await switchLanguage(newLocale)) || disposed) return;
  setLang(newLocale);
}

const [lang, setLang] = createRootHMR(() => {
  // equals:false: setting the same locale again still re-runs observers.
  const signal = createSignal("ja-JP", { equals: false });
  onCleanup(() => {
    disposed = true;
    I18nUtils.removeLocaleChangeListener(onLocaleChanged);
    unregisterProvider?.();
    unregisterProvider = undefined;
  });
  I18nUtils.addLocaleChangeListener(onLocaleChanged);
  return signal;
}, import.meta.hot);

/**
 * @param observer
 * @description For HMR, please run this function in `createRootHMR`
 * @example
 * ```ts
 * import { createRootHMR } from "@nora/solid-xul";
 *
 * createRootHMR(
 *   () => {
 *     addI18nObserver(observer);
 *   },
 *   import.meta.hot
 * );
 * ```
 */
export function addI18nObserver(observer: (locale: string) => void) {
  createEffect(() => {
    observer(lang());
  });
}

export function setLanguage(lang: string) {
  setLang(lang);
}

export function isSupportedLocale(locale: string) {
  return catalog.isSupported(locale);
}
