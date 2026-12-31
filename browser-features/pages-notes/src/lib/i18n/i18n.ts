import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import { lazyLocaleBackend, localesOf } from "./lazy-locales.ts";

// vi-VN and en-US are bundled eagerly; other locales load on demand through
// lazyLocaleBackend (see lazy-locales.ts).
const translations = import.meta.glob(
  ["./locales/vi-VN.json", "./locales/en-US.json"],
  { eager: true, import: "default" },
);
const lazyTranslations = import.meta.glob(
  ["./locales/*.json", "!./locales/vi-VN.json", "!./locales/en-US.json"],
  { import: "default" },
);

// Convert glob imports to the format expected by i18next
const modules: Record<string, Record<string, object>> = {};
for (const [path, content] of Object.entries(translations)) {
  const lng = path.match(/locales\/(.*)\.json/)![1];
  modules[lng] = {
    translations: content as object,
  };
}
// Every bundled locale, eager or lazy.
const availableLocales = [
  ...localesOf(translations),
  ...localesOf(lazyTranslations),
];

// Map short language codes (e.g. "ja") to full locale tags (e.g. "ja-JP").
// navigator.language often returns short codes, but locale files use full tags.
// Prefer non-mac variants (ja-JP over ja-JP-mac).
function resolveLocale(lng: string): string {
  if (availableLocales.includes(lng)) return lng;
  return (
    availableLocales.find((l) => l.startsWith(lng + "-") && !l.endsWith("-mac")) ??
    availableLocales.find((l) => l.startsWith(lng + "-")) ??
    lng
  );
}

export async function initI18nextInstance() {
  i18n
    .use(lazyLocaleBackend(lazyTranslations))
    .use(LanguageDetector)
    .use(initReactI18next);

  try {
    i18n.on("initialized", () => {
      try {
        globalThis.dispatchEvent(new Event("noraneko:i18n-initialized"));
      } catch {
        /* ignore */
      }
    });
  } catch {
    /* ignore */
  }

  await i18n.init({
    debug: false,
    resources: modules,
    partialBundledLanguages: true,
    defaultNS: "translations",
    ns: ["translations"],
    fallbackLng: "en-US",
    supportedLngs: availableLocales,
    detection: {
      order: ["navigator", "querystring", "htmlTag"],
      caches: [],
      convertDetectedLanguage: resolveLocale,
    },
    interpolation: {
      escapeValue: false,
      defaultVariables: {
        productName: "Trome",
      },
    },
    react: {
      useSuspense: false,
    },
  });

  return i18n;
}

export default i18n;
