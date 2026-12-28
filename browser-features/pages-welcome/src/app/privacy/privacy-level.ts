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

/** Firefox applies the category's tracker and cookie prefs when it changes. */
export function privacyPrefWrites(level: PrivacyLevel): PrivacyPrefWrites {
  return { category: level, globalPrivacyControl: level === "strict" };
}
