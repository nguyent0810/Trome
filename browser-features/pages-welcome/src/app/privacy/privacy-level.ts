import type {
  CurrentPrivacyLevel,
  PrivacyLevel,
  PrivacyPrefWrites,
} from "./types.ts";

export const PRIVACY_LEVELS = [
  "standard",
  "strict",
] as const satisfies readonly PrivacyLevel[];

export const PRIVACY_PREFS = {
  category: "browser.contentblocking.category",
  globalPrivacyControl: "privacy.globalprivacycontrol.enabled",
} as const;

/** Reads the level from Firefox's content-blocking category pref. */
export function privacyLevelFromPrefs(
  category: string | null,
): CurrentPrivacyLevel {
  if (category === "strict" || category === "custom") return category;
  return "standard";
}

/**
 * Firefox applies the category's tracker and cookie prefs when it changes.
 * Only Strict turns Global Privacy Control on; Standard never turns off a
 * GPC choice the user made.
 */
export function privacyPrefWrites(level: PrivacyLevel): PrivacyPrefWrites {
  return level === "strict"
    ? { category: level, globalPrivacyControl: true }
    : { category: level };
}

/** Writes for the setup draft, or null when nothing would change. */
export function pendingPrivacyWrites(
  current: CurrentPrivacyLevel,
  draft: PrivacyLevel | null,
): PrivacyPrefWrites | null {
  if (draft === null || draft === current) return null;
  return privacyPrefWrites(draft);
}
