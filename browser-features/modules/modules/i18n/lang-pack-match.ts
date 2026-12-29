// SPDX-License-Identifier: MPL-2.0

export function findRequestedLangPack<T extends { target_locale: string }>(
  available: T[] | null,
  requested: string,
): T | null {
  const locale = requested.split(",", 1)[0]?.trim().replaceAll("_", "-");
  if (!locale) return null;

  // Language pack identifiers can be less specific than requested app locales:
  // Firefox publishes Japanese as "ja", while an existing preference may be "ja-JP".
  const exact = available?.find((pack) =>
    pack.target_locale.toLowerCase() === locale.toLowerCase()
  );
  if (exact) return exact;

  const subtags = locale.split("-");
  const language = subtags[0];
  // Script-qualified requests such as zh-Hant-TW use the regional pack zh-TW.
  const region = subtags.slice(1).find((subtag) =>
    /^[A-Za-z]{2}$/.test(subtag) || /^\d{3}$/.test(subtag)
  );
  if (region) {
    const regional = available?.find((pack) =>
      pack.target_locale.toLowerCase() ===
        `${language}-${region}`.toLowerCase()
    );
    if (regional) return regional;
  }
  if (language === locale) return null;
  return available?.find((pack) =>
    pack.target_locale.toLowerCase() === language.toLowerCase()
  ) ?? null;
}

/**
 * Whether the first requested locale (e.g. "vi,en-US") is already served by
 * one of the available app locales (packaged or from an installed language
 * pack), so no AMO lookup is needed.
 */
export function isRequestedLocaleAvailable(
  requested: string,
  availableLocales: readonly string[],
): boolean {
  return findRequestedLangPack(
    availableLocales.map((target_locale) => ({ target_locale })),
    requested,
  ) !== null;
}

/**
 * Locales for Trome's own strings. Normally Firefox's negotiated app locales;
 * when the user explicitly requested a locale whose language pack is not
 * installed yet (offline first run), put it first so Trome pages that ship
 * that translation already use it. Pages without it fall back to en-US.
 */
export function localesForTromeStrings(
  requested: string | null,
  appLocales: readonly string[],
): string[] {
  const first = requested?.split(",", 1)[0]?.trim().replaceAll("_", "-");
  if (!first || isRequestedLocaleAvailable(first, appLocales)) {
    return [...appLocales];
  }
  return [first, ...appLocales];
}

/**
 * Identifies what a startup language-pack check depends on. The check (which
 * may ask addons.mozilla.org) runs again only when the app version or the
 * requested/system locales change.
 */
export function langPackCheckKey(
  appVersion: string,
  locales: readonly string[],
): string {
  return `${appVersion}|${locales.join(",")}`;
}

export function shouldCheckLangPack(lastKey: string, key: string): boolean {
  return lastKey !== key;
}

export type LangPackCheckOutcome =
  | "installed"
  | "already-available"
  | "no-pack"
  | "failed";

/** Only a failed attempt (network, install error) is retried next start. */
export function shouldRecordLangPackCheck(
  outcome: LangPackCheckOutcome,
): boolean {
  return outcome !== "failed";
}

export type Negotiation<T> =
  | { kind: "install"; pack: T }
  | { kind: "no-pack" }
  | { kind: "failed" };

/**
 * Pick a language pack for the system locale from the AMO list, with the
 * same fallbacks as Firefox's LangPackMatcher. A missing list (AMO not
 * reachable) is a failure, not "no pack".
 */
export function negotiateFromList<T extends { target_locale: string }>(
  available: T[] | null,
  systemLocale: string,
): Negotiation<T> {
  if (!available) return { kind: "failed" };
  const locale = systemLocale.trim().replaceAll("_", "-");
  if (!locale) return { kind: "no-pack" };
  const language = locale.split("-")[0].toLowerCase();
  const pack = findRequestedLangPack(available, locale) ??
    available.find((candidate) =>
      candidate.target_locale.toLowerCase() === language
    ) ??
    available.find((candidate) =>
      candidate.target_locale.toLowerCase().startsWith(`${language}-`)
    ) ??
    null;
  return pack ? { kind: "install", pack } : { kind: "no-pack" };
}
