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
  DISABLED_FEATURES_PREF,
  FEATURE_GATES,
  featureNameOf,
  featuresNotLoaded,
  type HeldBackFeature,
  parseDisabledFeatures,
  planFeatureLoading,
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
  const modules = await loadEnabledModules(enabled_features, disabled_features);
  performance.mark("noraneko:loader:imported", {
    detail: { modules: modules.map((m) => m.name) },
  });

  // Initialize modules after session is ready
  await initializeModules(modules);
  performance.mark("noraneko:loader:initialized");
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

async function loadEnabledModules(
  enabled_features: typeof MODULES_KEYS,
  disabled_features: ReadonlySet<string>,
): Promise<LoaderModule[]> {
  const isWebPanelChild = isWebPanelChildWindow();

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
        for (const name of featuresNotLoaded(Object.keys(categoryValue), plan.now)) {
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

      return plan.now.map((moduleName) =>
        importModule(categoryValue[moduleName], moduleName)
      );
    },
  );

  const results = await Promise.all(promises);
  return results.filter((m): m is LoaderModule => m !== null);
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
  _registerModuleLoadState("__init_all__", true);
  await _rejectOtherLoadStates();
}
