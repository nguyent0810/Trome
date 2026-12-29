const { LangPackMatcher } = ChromeUtils.importESModule(
  "moz-src:///intl/locale/LangPackMatcher.sys.mjs",
);
import {
  findRequestedLangPack,
  isRequestedLocaleAvailable,
  langPackCheckKey,
  type LangPackCheckOutcome,
  localesForTromeStrings,
  negotiateFromList,
  shouldCheckLangPack,
  shouldRecordLangPackCheck,
} from "./lang-pack-match.ts";

/** Key of the last startup language-pack check that completed. */
const LANG_PACK_CHECK_PREF = "trome.i18n.langPackCheck";

/** Outcomes of a completed attempt; a failed one throws instead. */
type LangPackResult = Exclude<LangPackCheckOutcome, "failed">;

class i18nUtils {
  private static readonly LOCALE_OBSERVER_KEY = "intl:app-locales-changed";
  private get browserRequestedLocales(): string[] {
    const appLocales = Services.locale.appLocalesAsBCP47 ||
      [this.fallBackLocale];
    // Before the requested language pack is installed (e.g. offline first
    // run with the RequestedLocales policy), Trome strings still follow it.
    return localesForTromeStrings(
      this.isUserLocaleSet ? this.getRequestedLocaleFromPref : null,
      appLocales,
    );
  }

  private get fallBackLocale(): string {
    return "en-US";
  }

  private get operatingSystemLocale(): string {
    return Services.locale.requestedLocales?.[0] || this.fallBackLocale;
  }

  private get isUserLocaleSet(): boolean {
    const pref = "intl.locale.requested";
    return Services.prefs.prefHasUserValue(pref);
  }

  private get getRequestedLocaleFromPref(): string {
    const pref = "intl.locale.requested";
    return Services.prefs
      .getStringPref(pref, this.fallBackLocale)
      .split(",")[0];
  }

  private async getLangPackInfoFromPref(): Promise<unknown | null> {
    const requestedLocale = this.getRequestedLocaleFromPref;
    const availableLangPacks = await LangPackMatcher.mockable
      .getAvailableLangpacks();
    if (!availableLangPacks) {
      // addons.mozilla.org could not be reached: retry on a later start.
      throw new Error("Language pack list is unavailable");
    }
    return findRequestedLangPack(availableLangPacks, requestedLocale);
  }

  // Map of language-only codes to preferred BCP47 locales
  private readonly localeMap: Record<string, string> = {
    // Ensure 'ja' maps to 'ja-JP' so Japanese prefers Japan regional variant
    ja: "ja-JP", // --- 拡張例 ---
    de: "de-DE", // ドイツ語 -> ドイツ
    fr: "fr-FR", // フランス語 -> フランス
    it: "it-IT", // イタリア語 -> イタリア
    nl: "nl-NL", // オランダ語 -> オランダ
    pl: "pl-PL", // ポーランド語 -> ポーランド
    ru: "ru-RU", // ロシア語 -> ロシア
    tr: "tr-TR", // トルコ語 -> トルコ
    uk: "uk-UA", // ウクライナ語 -> ウクライナ
    cs: "cs-CZ", // チェコ語 -> チェコ
    da: "da-DK", // デンマーク語 -> デンマーク
    fi: "fi-FI", // フィンランド語 -> フィンランド
    el: "el-GR", // ギリシャ語 -> ギリシャ
    hu: "hu-HU", // ハンガリー語 -> ハンガリー
    ro: "ro-RO", // ルーマニア語 -> ルーマニア
    ko: "ko-KR", // 韓国語 -> 韓国
    id: "id-ID", // インドネシア語 -> インドネシア
    th: "th-TH", // タイ語 -> タイ
    vi: "vi-VN", // ベトナム語 -> ベトナム
    he: "he-IL", // ヘブライ語 -> イスラエル
  };

  // Normalize a single locale string: if it lacks a region, map it when possible
  private mapLocale(locale: string | null | undefined): string {
    if (!locale) return this.fallBackLocale;
    const trimmed = locale.trim();
    if (!trimmed) return this.fallBackLocale;
    // If already a regionalized code like 'en-US' or 'ja-JP', return as-is
    if (trimmed.includes("-")) return trimmed;
    const key = trimmed.toLowerCase();
    // If we have a mapping, use it
    if (this.localeMap[key]) return this.localeMap[key];

    // Fallback: if OS locale has the same language, prefer the OS regionalized locale
    try {
      const os = this.operatingSystemLocale; // e.g. 'ja-JP'
      const osLang = os.split("-")[0].toLowerCase();
      if (osLang === key && os.includes("-")) return os;
    } catch {
      // ignore and fall through
    }

    // Otherwise return the original trimmed value (language-only)
    return trimmed;
  }

  // Return the browser requested locales after mapping/normalization
  public getBrowserRequestedLocalesMapped(): string[] {
    try {
      return this.browserRequestedLocales.map((l) => this.mapLocale(l));
    } catch {
      return [this.fallBackLocale];
    }
  }

  // Return the primary mapped browser locale (first preference)
  public getPrimaryBrowserLocaleMapped(): string {
    const mapped = this.getBrowserRequestedLocalesMapped();
    return mapped.length ? mapped[0] : this.fallBackLocale;
  }

  // Observers/listeners for locale changes. Each listener receives the new locale string.
  private listeners: Array<(newLocale: string) => void> = [];
  private observerBound = this.onLocaleChanged.bind(this);

  constructor() {
    // Register to listen for locale changes when the singleton is created
    try {
      Services.obs.addObserver(
        this.observerBound,
        i18nUtils.LOCALE_OBSERVER_KEY,
      );
    } catch {
      // If registration fails, keep going; listeners can still be added and removed
      // but they won't be triggered by the observer.
    }

    this.checkLangPackOnStartup();
  }

  /**
   * Install the requested lang pack (user-set pref) or negotiate one for the
   * system locale. This may ask addons.mozilla.org, so it runs on the first
   * start and again only after an update or a locale change. A failed attempt
   * (e.g. offline first run) is not recorded and is retried next start.
   */
  private checkLangPackOnStartup(): void {
    const usePref = this.isUserLocaleSet;
    const key = langPackCheckKey(Services.appinfo.version, [
      usePref ? this.getRequestedLocaleFromPref : "",
      ...(Services.locale.requestedLocales ?? []),
      this.operatingSystemLocale,
    ]);
    const lastKey = Services.prefs.getStringPref(LANG_PACK_CHECK_PREF, "");
    if (!shouldCheckLangPack(lastKey, key)) return;
    this.installLangPackAsRequested(usePref)
      .then((outcome) => {
        if (shouldRecordLangPackCheck(outcome)) {
          Services.prefs.setStringPref(LANG_PACK_CHECK_PREF, key);
        }
      })
      .catch(() => {
        console.error("Failed to install lang pack on startup");
      });
  }

  private onLocaleChanged(_subject: unknown, topic: string, _data: string) {
    if (topic !== i18nUtils.LOCALE_OBSERVER_KEY) return;
    // Determine the new primary mapped locale and pass it to listeners
    const newLocale = this.getPrimaryBrowserLocaleMapped();
    // Notify registered listeners with the new locale
    for (const cb of Array.from(this.listeners)) {
      try {
        cb(newLocale);
      } catch {
        // swallow listener errors to avoid breaking other listeners
      }
    }
  }

  // Public API to add/remove listeners
  public addLocaleChangeListener(cb: (newLocale: string) => void): void {
    const isNew = !this.listeners.includes(cb);
    if (isNew) this.listeners.push(cb);
    // Fire immediately so the listener can perform initial initialization
    try {
      cb(this.getPrimaryBrowserLocaleMapped());
    } catch {
      // swallow listener errors to avoid breaking the caller
    }
  }

  public removeLocaleChangeListener(cb: (newLocale: string) => void): void {
    this.listeners = this.listeners.filter((l) => l !== cb);
  }

  public getOperatingSystemLocale(): string {
    // Return the mapped/normalized operating system locale so callers
    // always receive a regionalized BCP47 locale when possible.
    try {
      const os = this.operatingSystemLocale;
      return this.mapLocale(os);
    } catch {
      return this.fallBackLocale;
    }
  }

  public normalizeLocale(locale: string): string {
    return this.mapLocale(locale);
  }

  public async installLangPackAsRequested(
    refPref = false,
  ): Promise<LangPackResult> {
    if (refPref) {
      // Already packaged or installed: skip the AMO request on every start.
      if (
        isRequestedLocaleAvailable(
          this.getRequestedLocaleFromPref,
          Services.locale.availableLocales,
        )
      ) {
        return "already-available";
      }
      const langPackInfo = await this.getLangPackInfoFromPref();
      if (langPackInfo) {
        const installed = await LangPackMatcher.ensureLangPackInstalled(
          langPackInfo,
        );
        if (!installed) {
          throw new Error("Requested language pack installation failed");
        }
        return "installed";
      }
      // The list was fetched but has no pack for this locale.
      return "no-pack";
    } else {
      // Same choice as LangPackMatcher.negotiateLangPackForLanguageMismatch,
      // but an unreachable AMO is reported as a failure (retried next start)
      // instead of looking like "no pack for this locale".
      const negotiation = negotiateFromList(
        await LangPackMatcher.mockable.getAvailableLangpacks(),
        LangPackMatcher.mockable.getSystemLocale() ?? "",
      );
      if (negotiation.kind === "failed") {
        throw new Error("Language pack list is unavailable");
      }
      if (negotiation.kind === "install") {
        const installed = await LangPackMatcher.ensureLangPackInstalled(
          negotiation.pack,
        );
        if (!installed) {
          throw new Error("Negotiated language pack installation failed");
        }
        return "installed";
      }
    }
    return "no-pack";
  }

  public installLangPack(locale: string): Promise<void> {
    return LangPackMatcher.ensureLangPackInstalled(locale);
  }

  private static instance: i18nUtils;
  public static getInstance(): i18nUtils {
    if (!i18nUtils.instance) {
      i18nUtils.instance = new i18nUtils();
    }
    return i18nUtils.instance;
  }

  // ===== Translation provider API =====
  // A shared accessor for a translation provider (e.g. i18next) registered
  // by the UI bundle so chrome scripts can synchronously obtain translations
  // without racing on module initialization.
  private readonly translationProviders: Array<
    { provider: TranslationProvider }
  > = [];

  public registerTranslationProvider(
    provider: TranslationProvider,
  ): () => void {
    const registration = { provider };
    this.translationProviders.push(registration);
    try {
      const readiness = provider?.isInitializedPromise;
      if (typeof readiness?.then === "function") {
        readiness
          .then(() => {
            if (this.translationProviders.includes(registration)) {
              Services.obs.notifyObservers(
                null as unknown as object,
                "noraneko-i18n-initialized",
              );
            }
          })
          .catch(() => {
            // Readiness notifications are best effort.
          });
      }
    } catch {
      // A broken readiness promise should not prevent registration or cleanup.
    }
    return () => {
      const index = this.translationProviders.indexOf(registration);
      if (index !== -1) this.translationProviders.splice(index, 1);
    };
  }

  public getTranslationProvider(): TranslationProvider | null {
    return this.translationProviders.at(-1)?.provider ?? null;
  }

  /**
   * Await provider initialization if present; resolves quickly if no provider
   * or no initialization promise is exposed.
   */
  public async waitForProviderInit(timeoutMs = 3000): Promise<void> {
    const p = this.getTranslationProvider()?.isInitializedPromise;
    if (!p) return;
    try {
      await Promise.race([
        p,
        new Promise((_, rej) =>
          setTimeout(() => rej(new Error("timeout")), timeoutMs)
        ),
      ]);
    } catch {
      // ignore errors/timeouts
    }
  }
}
export const I18nUtils = i18nUtils.getInstance();

// TranslationProvider type exposed after the singleton so other modules can
// import types from here if necessary.
export type TranslationProvider = {
  t?: (key: string, opts?: Record<string, unknown>) => string | string[];
  isInitializedPromise?: Promise<unknown>;
  changeLanguage?: (lng: string) => Promise<unknown> | void;
  getI18next?: () => unknown;
};
