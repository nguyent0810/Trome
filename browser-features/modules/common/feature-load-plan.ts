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

/** Web apps (PWA/SSB). Read by the loader, NoranekoStartup and BrowserGlue. */
export const PWA_ENABLED_PREF = "floorp.browser.ssb.enabled";
export const PWA_ENABLED_DEFAULT = false;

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
  // Trome leaves web apps off: the module queried each tab's manifest on
  // every tab switch. The Hub's web app switch turns it on after a restart,
  // which SsbRestart and the command-line handler need as well.
  pwa: {
    pref: PWA_ENABLED_PREF,
    defaultValue: PWA_ENABLED_DEFAULT,
    live: false,
  },
};

/** "./mouse-gesture/index.ts" -> "mouse-gesture". */
export function featureNameOf(moduleKey: string): string {
  return moduleKey.replace(/^\.\//, "").replace(/\/index\.ts$/, "");
}

/**
 * Settings write `noraneko.features.disabled` (a JSON array of feature names
 * such as "workspaces") so features added in later versions stay on. Anything
 * that is not an array of strings disables nothing.
 */
export const DISABLED_FEATURES_PREF = "noraneko.features.disabled";

/**
 * Default value of `noraneko.features.disabled`: features Trome leaves out
 * until the user switches them on in Settings (Performance, heavy features).
 * The QR code generator has no switch of its own, so it is off this way.
 */
export const DEFAULT_DISABLED_FEATURE_KEYS: readonly string[] = [
  "./qr-code-generator/index.ts",
];

export function parseDisabledFeatures(raw: string): ReadonlySet<string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return new Set();
  }
  if (!Array.isArray(parsed)) return new Set();
  return new Set(
    parsed.filter((name): name is string => typeof name === "string")
      .map(featureNameOf),
  );
}

/**
 * Features other features import or the browser chrome depends on. They are
 * never removed by `noraneko.features.disabled` (switching workspaces off
 * would also hide the tabs of other workspaces).
 */
export const REQUIRED_FEATURES: ReadonlySet<string> = new Set([
  // common
  "workspaces",
  "designs",
  "ui-custom",
  "modal-parent",
  "chrome-css",
  "tab",
  "tabbar",
  // static
  "overrides",
  "prefs",
]);

/** Module keys whose feature is not in `disabled`, order kept. */
export function withoutDisabledFeatures(
  moduleKeys: readonly string[],
  disabled: ReadonlySet<string>,
): string[] {
  return moduleKeys.filter((key) => {
    const name = featureNameOf(key);
    return REQUIRED_FEATURES.has(name) || !disabled.has(name);
  });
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

/** Names of features among `allKeys` that are not in `loadedKeys`. */
export function featuresNotLoaded(
  allKeys: readonly string[],
  loadedKeys: readonly string[],
): string[] {
  const loaded = new Set(loadedKeys.map(featureNameOf));
  return allKeys.map(featureNameOf).filter((name) => !loaded.has(name));
}

/**
 * Features that show nothing in the first frame. The loader imports and
 * starts them after the window's startup features, when the window is idle.
 * A feature with a toolbar button, or one that draws a bar, still starts
 * with the window when that button is placed or the bar is on, so nothing
 * the user sees moves in late.
 */
export type IdleFeature = {
  /** Start with the window when this toolbar widget is placed. */
  eagerIfWidgetPlaced?: string;
  /** Start with the window when this preference is on. */
  eagerIfPrefOn?: string;
};

export const IDLE_FEATURES: Readonly<Record<string, IdleFeature>> = {
  "qr-code-generator": {},
  "reboot-panel-menu": {},
  "hub-panel-menu": {},
  "browser-share-mode": {},
  "external-browser": {},
  // Content-area menu customization; the menu is not open in the first frame.
  "context-menu": {},
  "profile-manager": { eagerIfWidgetPlaced: "profile-manager-button" },
  "undo-closed-tab": { eagerIfWidgetPlaced: "undo-closed-tab" },
  statusbar: { eagerIfPrefOn: "noraneko.statusbar.enable" },
};

export type StartupProbe = {
  /** Whether the toolbar widget is placed somewhere the user can see it. */
  isWidgetPlaced(widgetId: string): boolean;
  readBool(pref: string, fallback: boolean): boolean;
};

export type PhasedLoadPlan = {
  /** Start with the window, in the given order. */
  startup: string[];
  /** Start once the window is idle, in the given order. */
  idle: string[];
};

export function planStartupPhases(
  moduleKeys: readonly string[],
  idleFeatures: Readonly<Record<string, IdleFeature>>,
  probe: StartupProbe,
): PhasedLoadPlan {
  const plan: PhasedLoadPlan = { startup: [], idle: [] };
  for (const key of moduleKeys) {
    const rule = idleFeatures[featureNameOf(key)];
    const eager = !rule ||
      (rule.eagerIfWidgetPlaced !== undefined &&
        probe.isWidgetPlaced(rule.eagerIfWidgetPlaced)) ||
      (rule.eagerIfPrefOn !== undefined &&
        probe.readBool(rule.eagerIfPrefOn, false));
    (eager ? plan.startup : plan.idle).push(key);
  }
  return plan;
}

/** CustomizableUI area of the Trome status bar (statusbar-manager.tsx). */
export const STATUSBAR_AREA = "nora-statusbar";
const OVERFLOW_PANEL_AREA = "widget-overflow-fixed-list";

/**
 * Whether a toolbar widget will show at startup, read from the saved
 * `browser.uiCustomization.state` (CustomizableUI cannot answer before the
 * status bar registers its area, nor for a widget never created yet).
 * - No saved state, or a widget CustomizableUI has not seen: it is placed in
 *   its default toolbar area when created, so it shows.
 * - Placed in the status bar: shows when the status bar is on.
 * - In the overflow panel or the palette: hidden.
 * Unreadable state counts as shown, so nothing pops in late by mistake.
 */
export function isWidgetShownAtStartup(
  savedState: string,
  widgetId: string,
  statusbarOn: boolean,
): boolean {
  if (!savedState) return true;
  let state: { placements?: unknown; seen?: unknown };
  try {
    state = JSON.parse(savedState);
  } catch {
    return true;
  }
  if (!state || typeof state !== "object") return true;
  if (!Array.isArray(state.seen) || !state.seen.includes(widgetId)) {
    return true;
  }
  const placements = state.placements;
  if (!placements || typeof placements !== "object") return true;
  for (const [area, ids] of Object.entries(placements)) {
    if (!Array.isArray(ids) || !ids.includes(widgetId)) continue;
    if (area === OVERFLOW_PANEL_AREA) return false;
    if (area === STATUSBAR_AREA) return statusbarOn;
    return true;
  }
  return false;
}
