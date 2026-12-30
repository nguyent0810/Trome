/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  type Accessor,
  createEffect,
  createSignal,
  onCleanup,
  type Setter,
} from "solid-js";
import { createRootHMR } from "@nora/solid-xul";
import {
  type KeyboardShortcutConfig,
  type ShortcutConfig,
  zKeyboardShortcutConfig,
} from "./type.ts";
import {
  addMissingDefaultShortcuts,
  addMissingWebPanelShortcuts,
  clearLegacyConfig,
  migrateConfigToV2,
  migrateLegacyConfig,
  upgradePaletteShortcut,
} from "./migration.ts";
import { createDefaultConfig, RAIL_SHORTCUT_ACTIONS } from "./defaults.ts";
import { isRight } from "fp-ts/Either";

export {
  COMMAND_PALETTE_ACTION,
  createDefaultConfig,
  createDefaultShortcuts,
  createZenModeShortcut,
  FOCUS_MODE_ACTION,
  KEYBOARD_SHORTCUT_SCHEMA_VERSION,
  webPanelActionId,
  ZEN_MODE_ACTION,
} from "./defaults.ts";

export const KEYBOARD_SHORTCUT_ENABLED_PREF = "floorp.keyboardshortcut.enabled";
export const KEYBOARD_SHORTCUT_CONFIG_PREF = "floorp.keyboardshortcut.config";
/** Set once the sidebar-app shortcuts were offered to this profile. */
/**
 * Set once the palette moved from an old default (F2, Ctrl+Space) to the
 * platform default (Trome). Renamed with Alt+K so profiles moved to
 * Ctrl+Space by an earlier build move again.
 */
export const KEYBOARD_SHORTCUT_PALETTE_DEFAULT_PREF =
  "floorp.keyboardshortcut.paletteAltK";
export const KEYBOARD_SHORTCUT_WEB_PANEL_DEFAULTS_PREF =
  "floorp.keyboardshortcut.webPanelDefaultsAdded";
/** Set once the rail's Alt+0, Alt+U and Alt+M were offered to this profile. */
export const KEYBOARD_SHORTCUT_RAIL_DEFAULTS_PREF =
  "trome.keyboardshortcut.railDefaultsAdded";
export const KEYBOARD_SHORTCUT_SAFE_ERROR_HANDLING_PREF =
  "floorp.keyboardshortcut.safeErrorHandling";

export const defaultConfig: KeyboardShortcutConfig = createDefaultConfig();

export const strDefaultConfig = JSON.stringify(defaultConfig);

const normalizeConfig = (
  config: Record<string, unknown>,
): KeyboardShortcutConfig => {
  return migrateConfigToV2(config, defaultConfig);
};

export const parseConfig = (jsonStr: string): KeyboardShortcutConfig => {
  try {
    const parsed = JSON.parse(jsonStr);
    const normalized = normalizeConfig(parsed);
    const result = zKeyboardShortcutConfig.decode(normalized);
    if (isRight(result)) {
      return result.right;
    }
    console.warn(
      "Keyboard shortcut configuration validation failed, attempting to recover partial data",
    );
    return normalized;
  } catch (e) {
    console.error(
      "Failed to parse keyboard shortcut configuration JSON, using default",
      e,
    );
    return defaultConfig;
  }
};

function createEnabled(): [Accessor<boolean>, Setter<boolean>] {
  const [enabled, setEnabled] = createSignal(
    Services.prefs.getBoolPref(
      KEYBOARD_SHORTCUT_ENABLED_PREF,
      defaultConfig.enabled,
    ),
  );

  createEffect(() => {
    Services.prefs.setBoolPref(KEYBOARD_SHORTCUT_ENABLED_PREF, enabled());
  });

  const enabledObserver = () => {
    setEnabled(
      Services.prefs.getBoolPref(
        KEYBOARD_SHORTCUT_ENABLED_PREF,
        defaultConfig.enabled,
      ),
    );
  };

  Services.prefs.addObserver(KEYBOARD_SHORTCUT_ENABLED_PREF, enabledObserver);
  onCleanup(() => {
    Services.prefs.removeObserver(
      KEYBOARD_SHORTCUT_ENABLED_PREF,
      enabledObserver,
    );
  });

  return [enabled, setEnabled];
}

function createConfig(): [
  Accessor<KeyboardShortcutConfig>,
  Setter<KeyboardShortcutConfig>,
] {
  const legacyConfig = migrateLegacyConfig();
  if (legacyConfig) {
    clearLegacyConfig();
    Services.prefs.setStringPref(
      KEYBOARD_SHORTCUT_CONFIG_PREF,
      JSON.stringify(legacyConfig),
    );
  }

  let initialConfig = parseConfig(
    Services.prefs.getStringPref(
      KEYBOARD_SHORTCUT_CONFIG_PREF,
      strDefaultConfig,
    ),
  );
  // Profiles made before the sidebar-app shortcuts existed get them once;
  // the effect below saves the result.
  if (
    !Services.prefs.getBoolPref(
      KEYBOARD_SHORTCUT_WEB_PANEL_DEFAULTS_PREF,
      false,
    )
  ) {
    initialConfig = addMissingWebPanelShortcuts(initialConfig, defaultConfig);
    Services.prefs.setBoolPref(KEYBOARD_SHORTCUT_WEB_PANEL_DEFAULTS_PREF, true);
  }
  if (
    !Services.prefs.getBoolPref(KEYBOARD_SHORTCUT_RAIL_DEFAULTS_PREF, false)
  ) {
    initialConfig = addMissingDefaultShortcuts(
      initialConfig,
      defaultConfig,
      RAIL_SHORTCUT_ACTIONS,
    );
    Services.prefs.setBoolPref(KEYBOARD_SHORTCUT_RAIL_DEFAULTS_PREF, true);
  }
  if (
    !Services.prefs.getBoolPref(KEYBOARD_SHORTCUT_PALETTE_DEFAULT_PREF, false)
  ) {
    initialConfig = upgradePaletteShortcut(initialConfig, defaultConfig);
    Services.prefs.setBoolPref(KEYBOARD_SHORTCUT_PALETTE_DEFAULT_PREF, true);
  }

  const [config, setConfig] = createSignal<KeyboardShortcutConfig>(
    initialConfig,
  );

  createEffect(() => {
    Services.prefs.setStringPref(
      KEYBOARD_SHORTCUT_CONFIG_PREF,
      JSON.stringify(config()),
    );
  });

  const configObserver = () => {
    setConfig(
      parseConfig(
        Services.prefs.getStringPref(
          KEYBOARD_SHORTCUT_CONFIG_PREF,
          strDefaultConfig,
        ),
      ),
    );
  };

  Services.prefs.addObserver(KEYBOARD_SHORTCUT_CONFIG_PREF, configObserver);
  onCleanup(() => {
    Services.prefs.removeObserver(
      KEYBOARD_SHORTCUT_CONFIG_PREF,
      configObserver,
    );
  });

  return [config, setConfig];
}

export const [_enabled, _setEnabled] = createRootHMR(
  createEnabled,
  import.meta.hot,
);
export const [_config, _setConfig] = createRootHMR(
  createConfig,
  import.meta.hot,
);

export const isEnabled = () => _enabled();
export const setEnabled = (value: boolean) => _setEnabled(value);
export const getConfig = () => _config();
export const setConfig = (value: KeyboardShortcutConfig) =>
  _setConfig(migrateConfigToV2(value, defaultConfig));

/**
 * Experiment "ks_safe_error_handling" — wraps getAction + fn invocation
 * in a single try-catch so callers can always run their cleanup.
 */
export function isSafeErrorHandling(): boolean {
  return Services.prefs.getBoolPref(
    KEYBOARD_SHORTCUT_SAFE_ERROR_HANDLING_PREF,
    true, // default: enabled (safe behavior)
  );
}

export function shortcutToString(shortcut: ShortcutConfig): string {
  const modifiers = [];
  if (shortcut.modifiers.alt) modifiers.push("Alt");
  if (shortcut.modifiers.ctrl) modifiers.push("Ctrl");
  if (shortcut.modifiers.meta) modifiers.push("Meta");
  if (shortcut.modifiers.shift) modifiers.push("Shift");

  return [...modifiers, shortcut.key.toUpperCase()].join("+");
}

export function stringToShortcut(str: string): ShortcutConfig {
  const parts = str.split("+").map((part) => part.toLowerCase());
  const key = parts.pop() || "";
  const modifiers = {
    alt: parts.includes("alt"),
    ctrl: parts.includes("ctrl"),
    meta: parts.includes("meta"),
    shift: parts.includes("shift"),
  };

  return { modifiers, key, action: "" }; // action は後で設定する必要があります
}
