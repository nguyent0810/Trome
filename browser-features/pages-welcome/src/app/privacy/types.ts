/** Privacy levels offered by the Trome welcome flow. */
export type PrivacyLevel = "standard" | "strict";

/** What the browser currently uses; "custom" means the user tuned Firefox. */
export type CurrentPrivacyLevel = PrivacyLevel | "custom";

/** Preference values written for a chosen level. */
export interface PrivacyPrefWrites {
  /** Value for browser.contentblocking.category. */
  category: PrivacyLevel;
  /** Value for privacy.globalprivacycontrol.enabled. */
  globalPrivacyControl: boolean;
}
