// SPDX-License-Identifier: MPL-2.0

/**
 * Decides which chrome feature modules the loader imports at window startup.
 *
 * A gated feature has its own on/off preference. While that preference is off
 * the module is not imported at all (no parse, no init). `live` gates are
 * imported later if the preference is switched on while the window is open;
 * the others keep their previous "restart to apply" behaviour.
 */
export type FeatureGate = {
  /** Preference that switches the feature on. */
  pref: string;
  /** Value used when the preference has no value. */
  defaultValue: boolean;
  /** Import and start the feature when the preference turns on at runtime. */
  live: boolean;
};

export type HeldBackFeature = { key: string; gate: FeatureGate };

export type FeatureLoadPlan = {
  /** Module keys to import now, in the given order. */
  now: string[];
  /** Module keys not imported because their feature is switched off. */
  later: HeldBackFeature[];
};

/**
 * Only features whose module does nothing useful while switched off belong
 * here. Features that render their own on/off control (statusbar) or are
 * imported by other features (workspaces) must stay ungated.
 */
export const FEATURE_GATES: Readonly<Record<string, FeatureGate>> = {
  // Service observes the preference and attaches on enable.
  "mouse-gesture": {
    pref: "floorp.mousegesture.enabled",
    defaultValue: false,
    live: true,
  },
  // init() returns early when off; enabling already required a restart.
  "tab-stacks": {
    pref: "floorp.tabstacks.enabled",
    defaultValue: false,
    live: false,
  },
  // init() returns early when off; enabling already required a restart.
  "split-view": {
    pref: "browser.tabs.splitView.enabled",
    defaultValue: false,
    live: false,
  },
};

/** "./mouse-gesture/index.ts" -> "mouse-gesture". */
export function featureNameOf(moduleKey: string): string {
  return moduleKey.replace(/^\.\//, "").replace(/\/index\.ts$/, "");
}

export function planFeatureLoading(
  moduleKeys: readonly string[],
  gates: Readonly<Record<string, FeatureGate>>,
  readBool: (pref: string, fallback: boolean) => boolean,
): FeatureLoadPlan {
  const plan: FeatureLoadPlan = { now: [], later: [] };
  for (const key of moduleKeys) {
    const gate = gates[featureNameOf(key)];
    if (!gate || readBool(gate.pref, gate.defaultValue)) {
      plan.now.push(key);
    } else {
      plan.later.push({ key, gate });
    }
  }
  return plan;
}
