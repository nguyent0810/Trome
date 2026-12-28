/** Privacy levels offered by the Trome welcome flow. */
export type PrivacyLevel = "standard" | "strict";

/** What the browser currently uses; "custom" means the user tuned Firefox. */
export type CurrentPrivacyLevel = PrivacyLevel | "custom";

/** Preference values written for a chosen level. */
export interface PrivacyPrefWrites {
  /** Value for browser.contentblocking.category. */
  category: PrivacyLevel;
  /** Value for privacy.globalprivacycontrol.enabled; omitted = leave as is. */
  globalPrivacyControl?: true;
}

/** Setup-wide Privacy step state; the draft is written on completion. */
export interface SetupPrivacyState {
  /** The draft if one was chosen, otherwise the browser's current level. */
  level: CurrentPrivacyLevel | null;
  ready: boolean;
  error: boolean;
  choose: (level: PrivacyLevel) => void;
  /** Writes the draft; resolves false when saving failed. */
  apply: () => Promise<boolean>;
}
