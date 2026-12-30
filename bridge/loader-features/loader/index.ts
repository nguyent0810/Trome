// SPDX-License-Identifier: MPL-2.0

// Shared type for modules loaded by the loader.
// Used as the common contract between loadEnabledModules and initializeModules.
interface LoaderModule {
  name: string;
  init?: () => Promise<void>;
  initBeforeSessionStoreInit?: () => Promise<void>;
  default?: new () => unknown;
}

import { initI18NForBrowserChrome } from "#i18n/config-browser-chrome.ts";
import { isWebPanelChildWindow } from "#features-chrome/common/panel-sidebar/utils/web-panel-context.ts";

import {
  DEFAULT_DISABLED_FEATURE_KEYS,
  DISABLED_FEATURES_PREF,
  FEATURE_GATES,
  featureNameOf,
  featuresNotLoaded,
  type HeldBackFeature,
  IDLE_FEATURES,
  parseDisabledFeatures,
  planFeatureLoading,
  planStartupPhases,
  type StartupProbe,
  withoutDisabledFeatures,
} from "#modules/common/feature-load-plan.ts";
import { handleContextMenuAfterMouseUp } from "#features-chrome/common/mouse-gesture/context-menu-policy.ts";
import { MODULES, MODULES_KEYS } from "./modules.ts";

/**
 * Light reset for features that do not run in this window, so state they
 * leave behind while on does not outlive them (no module import needed).
 */
const RESET_WHEN_NOT_LOADED: Readonly<Record<string, () => void>> = {
  // Gestures switch native context menus to mouseup on Linux/macOS.
  "mouse-gesture": () => handleContextMenuAfterMouseUp(false),
};
import {
  _registerModuleLoadState,
  _rejectOtherLoadStates,
} from "./modules-hooks.ts";

console.log("[noraneko] Initializing scripts...");

export default async function initScripts() {
  console.log("[noraneko] initScripts called");
  // A performance mark, not a user pref: a pref written on every window (and
  // every nested web panel) dirtied prefs.js and forced a disk write each time.
  performance.mark("noraneko:loader:start");

  // Import required modules and initialize i18n
  ChromeUtils.importESModule("resource://noraneko/modules/BrowserGlue.sys.mjs");
  const { NoranekoConstants } = ChromeUtils.importESModule(
    "resource://noraneko/modules/NoranekoConstants.sys.mjs",
  );
  initI18NForBrowserChrome();
  console.debug(
    `[noraneko-buildid2]\nuuid: ${NoranekoConstants.buildID2}\ndate: ${
      new Date(
        Number.parseInt(
          NoranekoConstants.buildID2.slice(0, 13).replace("-", ""),
          16,
        ),
      ).toISOString()
    }`,
  );

  setPrefFeatures(MODULES_KEYS);

  // Get enabled features from preferences
  const enabled_features = JSON.parse(
    Services.prefs.getStringPref("noraneko.features.enabled", "{}"),
  ) as typeof MODULES_KEYS;

  // Features the user switched off in Settings; never imported.
  const disabled_features = parseDisabledFeatures(
    Services.prefs.getStringPref(DISABLED_FEATURES_PREF, "[]"),
  );

  // Load enabled modules
  const { modules, idle } = await loadEnabledModules(
    enabled_features,
    disabled_features,
  );
  performance.mark("noraneko:loader:imported", {
    detail: { modules: modules.map((m) => m.name) },
  });

  // Initialize modules after session is ready
  await initializeModules(modules);
  _registerModuleLoadState("__init_all__", true);
  performance.mark("noraneko:loader:initialized");

  const idlePhase = startIdleModules(idle).finally(() =>
    _rejectOtherLoadStates()
  );
  // Test runs (chrome_root sets this marker before the loader) start right
  // after this function returns and expect every feature to be running.
  if (
    Services.prefs.getStringPref("nora.startup.mode", "").startsWith("test")
  ) {
    await idlePhase;
  }
}

function setPrefFeatures(all_features_keys: typeof MODULES_KEYS) {
  // Default-branch prefs are never saved to prefs.js. The value is the same
  // for every window, so only the first window of a session writes it.
  const value = JSON.stringify(all_features_keys);
  if (Services.prefs.prefIsLocked("noraneko.features.all")) return;
  const prefs = Services.prefs.getDefaultBranch(null as unknown as string);
  prefs.setStringPref("noraneko.features.all", value);
  Services.prefs.lockPref("noraneko.features.all");
  prefs.setStringPref("noraneko.features.enabled", value);
  // Settings reads this default too, so it shows those features as off.
  // A default from override.ini wins.
  if (prefs.getPrefType(DISABLED_FEATURES_PREF) === prefs.PREF_INVALID) {
    prefs.setStringPref(
      DISABLED_FEATURES_PREF,
      JSON.stringify(DEFAULT_DISABLED_FEATURE_KEYS),
    );
  }
}

function isPanelSidebarModule(moduleName: string): boolean {
  return featureNameOf(moduleName) === "panel-sidebar";
}

async function importModule(
  loadModule: () => Promise<unknown>,
  moduleName: string,
): Promise<LoaderModule | null> {
  try {
    const module = await loadModule();
    return {
      name: moduleName,
      ...(module as Omit<LoaderModule, "name">),
    };
  } catch (e) {
    console.error(`[noraneko] Failed to load module ${moduleName}:`, e);
    return null;
  }
}

/**
 * A feature switched off at startup is not imported. If its gate is `live`,
 * import and start it the first time its pref turns on in this window.
 */
function startWhenSwitchedOn(
  held: HeldBackFeature,
  loadModule: () => Promise<unknown>,
) {
  const observer = {
    observe() {
      if (!Services.prefs.getBoolPref(held.gate.pref, held.gate.defaultValue)) {
        return;
      }
      stop();
      importModule(loadModule, held.key).then(async (module) => {
        if (!module || window.closed) return;
        try {
          await module.initBeforeSessionStoreInit?.();
          await module.init?.();
          if (module.default) new module.default();
        } catch (e) {
          console.error(`[noraneko] Failed to start ${module.name}:`, e);
        }
      });
    },
  };
  const stop = () => {
    Services.prefs.removeObserver(held.gate.pref, observer);
    window.removeEventListener("unload", stop);
  };
  Services.prefs.addObserver(held.gate.pref, observer);
  window.addEventListener("unload", stop, { once: true });
}

type IdleModule = { key: string; load: () => Promise<unknown> };

/** Reads what the user sees at startup, for features that may wait. */
const startupProbe: StartupProbe = {
  isWidgetPlaced(widgetId) {
    try {
      const { CustomizableUI } = ChromeUtils.importESModule(
        "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs",
      );
      // false: also find widgets that this session has not created yet.
      const placement = CustomizableUI.getPlacementOfWidget(widgetId, false);
      return placement !== null &&
        placement.area !== CustomizableUI.AREA_FIXED_OVERFLOW_PANEL;
    } catch (e) {
      console.error(`[noraneko] Failed to read placement of ${widgetId}:`, e);
      return true;
    }
  },
  readBool: (pref, fallback) => Services.prefs.getBoolPref(pref, fallback),
};

async function loadEnabledModules(
  enabled_features: typeof MODULES_KEYS,
  disabled_features: ReadonlySet<string>,
): Promise<{ modules: LoaderModule[]; idle: IdleModule[] }> {
  const isWebPanelChild = isWebPanelChildWindow();
  const idle: IdleModule[] = [];

  const promises = Object.entries(MODULES).flatMap(
    ([categoryKey, categoryValue]) => {
      const listed = Object.keys(categoryValue).filter((moduleName) => {
        if (
          !(categoryKey in enabled_features) ||
          !enabled_features[
            categoryKey as keyof typeof enabled_features
          ].includes(moduleName)
        ) {
          return false;
        }

        if (isWebPanelChild) {
          return categoryKey === "common" && isPanelSidebarModule(moduleName);
        }

        return true;
      });
      const candidates = withoutDisabledFeatures(listed, disabled_features);

      const plan = categoryKey === "common"
        ? planFeatureLoading(
          candidates,
          FEATURE_GATES,
          (pref, fallback) => Services.prefs.getBoolPref(pref, fallback),
        )
        : { now: candidates, later: [] };

      if (categoryKey === "common" && !isWebPanelChild) {
        for (
          const name of featuresNotLoaded(Object.keys(categoryValue), plan.now)
        ) {
          try {
            RESET_WHEN_NOT_LOADED[name]?.();
          } catch (e) {
            console.error(`[noraneko] Failed to reset ${name}:`, e);
          }
        }
      }

      for (const held of plan.later) {
        console.debug(`[noraneko] ${held.key} is off; not imported`);
        if (held.gate.live) {
          startWhenSwitchedOn(held, categoryValue[held.key]);
        }
      }

      // Web panel windows only load panel-sidebar; it never waits.
      const phases = categoryKey === "common" && !isWebPanelChild
        ? planStartupPhases(plan.now, IDLE_FEATURES, startupProbe)
        : { startup: plan.now, idle: [] };
      for (const key of phases.idle) {
        idle.push({ key, load: categoryValue[key] });
      }

      return phases.startup.map((moduleName) =>
        importModule(categoryValue[moduleName], moduleName)
      );
    },
  );

  const results = await Promise.all(promises);
  return {
    modules: results.filter((m): m is LoaderModule => m !== null),
    idle,
  };
}

/** Resolves when the window is idle, or after `timeout` ms at the latest. */
function whenIdle(timeout: number): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(() => resolve(), { timeout });
    } else {
      setTimeout(resolve, 0);
    }
  });
}

/**
 * Imports and starts features that show nothing in the first frame, once the
 * window is idle: one feature per idle slice, so none of them makes a long
 * task, in the order the startup plan gave.
 */
async function startIdleModules(idle: readonly IdleModule[]): Promise<void> {
  if (idle.length === 0) return;
  await whenIdle(1500);
  if (window.closed) return;
  const imported = idle.map(({ key, load }) => importModule(load, key));
  for (const pending of imported) {
    const module = await pending;
    if (!module) continue;
    await whenIdle(500);
    if (window.closed) return;
    try {
      await module.initBeforeSessionStoreInit?.();
      await module.init?.();
      if (module.default) new module.default();
      _registerModuleLoadState(module.name, true);
    } catch (e) {
      console.error(`[noraneko] Failed to init module ${module.name}:`, e);
      _registerModuleLoadState(module.name, false);
    }
  }
  performance.mark("noraneko:loader:idle-initialized", {
    detail: { modules: idle.map((m) => m.key) },
  });
}

async function initializeModules(modules: LoaderModule[]) {
  const isWebPanelChild = isWebPanelChildWindow();

  for (const module of modules) {
    try {
      await module?.initBeforeSessionStoreInit?.();
    } catch (e) {
      console.error(
        `[noraneko] Failed to initBeforeSessionStoreInit module ${module.name}:`,
        e,
      );
    }
  }

  if (!isWebPanelChild) {
    // @ts-expect-error SessionStore type not defined
    await SessionStore.promiseInitialized;
  }

  for (const module of modules) {
    try {
      if (module?.init) {
        await module.init();
      }
      if (module?.default) {
        new module.default();
      }
      _registerModuleLoadState(module.name, true);
    } catch (e) {
      console.error(`[noraneko] Failed to init module ${module.name}:`, e);
      _registerModuleLoadState(module.name, false);
    }
  }
}
