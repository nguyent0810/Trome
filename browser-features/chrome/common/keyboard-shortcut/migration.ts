/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import type { KeyboardShortcutConfig, ShortcutConfig } from "./type.ts";
import {
  COMMAND_PALETTE_ACTION,
  createDefaultConfig,
  KEYBOARD_SHORTCUT_SCHEMA_VERSION,
  WEB_PANEL_ACTION_PREFIX,
  ZEN_MODE_ACTION,
} from "./defaults.ts";

const LEGACY_PREF = "floorp.browser.nora.csk.data";

interface LegacyModifiers {
  alt: boolean;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
}

interface LegacyShortcutConfig {
  key: string;
  modifiers: LegacyModifiers;
}

type LegacyConfig = Record<string, LegacyShortcutConfig>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Normalize the current JSON preference to schema version 2.
 *
 * Only schema-less/older configurations receive the Zen shortcut. A version 2
 * configuration without Zen is an intentional user deletion and is preserved.
 */
export function migrateConfigToV2(
  value: unknown,
  defaults: KeyboardShortcutConfig = createDefaultConfig(),
): KeyboardShortcutConfig {
  const source = isRecord(value) ? value : {};
  const sourceShortcuts = isRecord(source.shortcuts)
    ? source.shortcuts as Record<string, ShortcutConfig>
    : null;
  const shortcuts = sourceShortcuts
    ? { ...sourceShortcuts }
    : { ...defaults.shortcuts };

  if (
    source.schemaVersion !== KEYBOARD_SHORTCUT_SCHEMA_VERSION &&
    !Object.values(shortcuts).some((shortcut) =>
      isRecord(shortcut) && shortcut.action === ZEN_MODE_ACTION
    )
  ) {
    shortcuts[ZEN_MODE_ACTION] = defaults.shortcuts[ZEN_MODE_ACTION];
  }

  return {
    ...source,
    schemaVersion: KEYBOARD_SHORTCUT_SCHEMA_VERSION,
    enabled: typeof source.enabled === "boolean"
      ? source.enabled
      : defaults.enabled,
    shortcuts,
  } as KeyboardShortcutConfig;
}

function sameCombo(a: ShortcutConfig, b: ShortcutConfig): boolean {
  return a.key === b.key &&
    a.modifiers.alt === b.modifiers.alt &&
    a.modifiers.ctrl === b.modifiers.ctrl &&
    a.modifiers.meta === b.modifiers.meta &&
    a.modifiers.shift === b.modifiers.shift;
}

/**
 * Give an existing configuration the sidebar-app shortcuts (Alt+1...9) it
 * lacks, without a schema bump: the caller runs this once per profile and
 * remembers it, so shortcuts the user deletes later stay deleted. A default
 * is skipped when its id or action is already bound, or when its key
 * combination already belongs to another shortcut.
 */
export function addMissingWebPanelShortcuts(
  config: KeyboardShortcutConfig,
  defaults: KeyboardShortcutConfig = createDefaultConfig(),
): KeyboardShortcutConfig {
  const shortcuts = { ...config.shortcuts };
  const existing = Object.values(shortcuts);
  for (const [id, shortcut] of Object.entries(defaults.shortcuts)) {
    if (!id.startsWith(WEB_PANEL_ACTION_PREFIX)) continue;
    if (
      Object.hasOwn(shortcuts, id) ||
      existing.some((other) =>
        other.action === shortcut.action || sameCombo(other, shortcut)
      )
    ) {
      continue;
    }
    shortcuts[id] = { ...shortcut, modifiers: { ...shortcut.modifiers } };
  }
  return { ...config, shortcuts };
}

/**
 * Give an existing configuration the defaults bound to `actions` (the rail's
 * Alt+0, Alt+U, Alt+M) that it lacks, under the same rules as the sidebar-app
 * shortcuts above: once per profile, never over an id, action or key the
 * configuration already has.
 */
export function addMissingDefaultShortcuts(
  config: KeyboardShortcutConfig,
  defaults: KeyboardShortcutConfig,
  actions: readonly string[],
): KeyboardShortcutConfig {
  const shortcuts = { ...config.shortcuts };
  const existing = Object.values(shortcuts);
  for (const [id, shortcut] of Object.entries(defaults.shortcuts)) {
    if (!actions.includes(shortcut.action)) continue;
    if (
      Object.hasOwn(shortcuts, id) ||
      existing.some((other) =>
        other.action === shortcut.action || sameCombo(other, shortcut)
      )
    ) {
      continue;
    }
    shortcuts[id] = { ...shortcut, modifiers: { ...shortcut.modifiers } };
  }
  return { ...config, shortcuts };
}

/** Earlier palette defaults: Floorp's F2, and Ctrl+Space from a Trome build. */
const OLD_PALETTE_DEFAULTS: readonly ShortcutConfig[] = [
  {
    key: "F2",
    modifiers: { alt: false, ctrl: false, meta: false, shift: false },
    action: COMMAND_PALETTE_ACTION,
  },
  {
    key: "Space",
    modifiers: { alt: false, ctrl: true, meta: false, shift: false },
    action: COMMAND_PALETTE_ACTION,
  },
];

/**
 * Move the command palette from an old default (F2, Ctrl+Space) to the
 * platform default (Alt+K on Windows and Linux). Runs once per profile. A
 * shortcut the user rebound or deleted stays as it is, and so does the old
 * key when another shortcut already uses the new one.
 */
export function upgradePaletteShortcut(
  config: KeyboardShortcutConfig,
  defaults: KeyboardShortcutConfig = createDefaultConfig(),
): KeyboardShortcutConfig {
  const current = config.shortcuts[COMMAND_PALETTE_ACTION];
  const next = defaults.shortcuts[COMMAND_PALETTE_ACTION];
  if (
    !current || !next || current.action !== COMMAND_PALETTE_ACTION ||
    !OLD_PALETTE_DEFAULTS.some((old) => sameCombo(current, old)) ||
    sameCombo(current, next) ||
    Object.values(config.shortcuts).some((other) => sameCombo(other, next))
  ) {
    return config;
  }
  return {
    ...config,
    shortcuts: {
      ...config.shortcuts,
      [COMMAND_PALETTE_ACTION]: { ...next, modifiers: { ...next.modifiers } },
    },
  };
}

export function migrateLegacyConfig(): KeyboardShortcutConfig | null {
  try {
    if (!Services.prefs.prefHasUserValue(LEGACY_PREF)) {
      return null;
    }

    const legacyData = JSON.parse(
      Services.prefs.getStringPref(LEGACY_PREF, "{}"),
    ) as LegacyConfig;

    const shortcuts: Record<string, ShortcutConfig> = {};
    for (const [action, config] of Object.entries(legacyData)) {
      if (typeof config === "object" && config !== null) {
        shortcuts[action] = {
          key: config.key,
          modifiers: config.modifiers,
          action: action,
        };
      }
    }

    return {
      enabled: true,
      shortcuts,
    };
  } catch (e) {
    console.error("Failed to migrate legacy keyboard shortcut config:", e);
    return null;
  }
}

export function clearLegacyConfig() {
  try {
    if (Services.prefs.prefHasUserValue(LEGACY_PREF)) {
      Services.prefs.clearUserPref(LEGACY_PREF);
    }
  } catch (e) {
    console.error("Failed to clear legacy keyboard shortcut config:", e);
  }
}
