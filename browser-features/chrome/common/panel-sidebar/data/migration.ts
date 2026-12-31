/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { PanelSidebarStaticNames } from "../utils/panel-sidebar-static-names";
import type { Panel, PanelSidebarConfig } from "../utils/type";

type StringPrefSnapshot = {
  hasUserValue: boolean;
  value: string;
};

type StringPrefStore = {
  prefHasUserValue(name: string): boolean;
  getStringPref(name: string): string;
  setStringPref(name: string, value: string): void;
  clearUserPref(name: string): void;
};

type MigratedPreferenceValues = {
  legacyPrefName: string;
  dataPrefName: string;
  serializedSidebar: string;
  configPrefName: string;
  serializedConfig: string;
};

function snapshotStringPref(
  prefs: StringPrefStore,
  name: string,
): StringPrefSnapshot {
  const hasUserValue = prefs.prefHasUserValue(name);
  return {
    hasUserValue,
    value: hasUserValue ? prefs.getStringPref(name) : "",
  };
}

function restoreStringPref(
  prefs: StringPrefStore,
  name: string,
  snapshot: StringPrefSnapshot,
) {
  const hasUserValue = prefs.prefHasUserValue(name);
  if (
    hasUserValue === snapshot.hasUserValue &&
    (!hasUserValue || prefs.getStringPref(name) === snapshot.value)
  ) {
    return;
  }
  if (snapshot.hasUserValue) {
    prefs.setStringPref(name, snapshot.value);
  } else {
    prefs.clearUserPref(name);
  }
}

export function commitMigratedPreferences(
  prefs: StringPrefStore,
  values: MigratedPreferenceValues,
) {
  const snapshots = new Map<string, StringPrefSnapshot>([
    [values.dataPrefName, snapshotStringPref(prefs, values.dataPrefName)],
    [values.configPrefName, snapshotStringPref(prefs, values.configPrefName)],
    [values.legacyPrefName, snapshotStringPref(prefs, values.legacyPrefName)],
  ]);

  try {
    prefs.setStringPref(values.dataPrefName, values.serializedSidebar);
    prefs.setStringPref(values.configPrefName, values.serializedConfig);
    prefs.clearUserPref(values.legacyPrefName);
  } catch (error) {
    for (const [name, snapshot] of snapshots) {
      try {
        restoreStringPref(prefs, name, snapshot);
      } catch (rollbackError) {
        console.error(
          `[PanelSidebar] Failed to roll back preference ${name}.`,
          rollbackError,
        );
      }
    }
    throw error;
  }
}

export function migratePanelSidebarData() {
  migrateLegacySidebarData();
  try {
    migrateTromePresets(Services.prefs);
  } catch (error) {
    console.warn("[PanelSidebar] Failed to migrate preset panels.", error);
  }
}

function migrateLegacySidebarData() {
  const oldData = Services.prefs.getCharPref(
    "floorp.browser.sidebar2.data",
    undefined,
  );

  if (oldData) {
    try {
      const newSidebar = convertSidebar(JSON.parse(oldData) as OldSidebar);
      const serializedSidebar = JSON.stringify(newSidebar);

      // Create a new config
      const globalWidth = Services.prefs.getIntPref(
        "floorp.browser.sidebar2.global.webpanel.width",
        400,
      );

      const autoUnload = Services.prefs.getBoolPref(
        "floorp.browser.sidebar2.hide.to.unload.panel.enabled",
        false,
      );

      const position_start = Services.prefs.getBoolPref(
        "floorp.browser.sidebar.right",
        true,
      );

      let displayed = Services.prefs.getBoolPref(
        "floorp.browser.sidebar.is.displayed",
        true,
      );
      const enabled = Services.prefs.getBoolPref(
        "floorp.browser.sidebar.enable",
        true,
      );

      if (!enabled || !displayed) {
        // If either the old 'enable' pref or 'displayed' pref is false, set displayed to false.
        // This ensures that if the sidebar was previously disabled or hidden, it remains so.
        displayed = false;
      }

      const config: PanelSidebarConfig = {
        globalWidth,
        autoUnload,
        position_start,
        displayed,
        webExtensionRunningEnabled: false,
      };
      const serializedConfig = JSON.stringify(config);
      const legacyPrefName = "floorp.browser.sidebar2.data";
      commitMigratedPreferences(Services.prefs, {
        legacyPrefName,
        dataPrefName: PanelSidebarStaticNames.panelSidebarDataPrefName,
        serializedSidebar,
        configPrefName: PanelSidebarStaticNames.panelSidebarConfigPrefName,
        serializedConfig,
      });
    } catch (error) {
      console.warn(
        "[PanelSidebar] Failed to migrate legacy panel data; using the current panel configuration.",
        error,
      );
    }
  }
}

type OldSidebarData = {
  url: string;
  width?: number;
  usercontext?: number;
  zoomLevel?: number;
};

type OldSidebar = {
  data: { [key: string]: OldSidebarData };
  index: string[];
};

type NewSidebarItem = {
  id: string;
  type: "extension" | "static" | "web";
  width: number;
  url: string;
  userContextId: number | null;
  zoomLevel: number | null;
};

type NewSidebar = {
  data: NewSidebarItem[];
};

export function convertSidebar(oldSidebar: OldSidebar): NewSidebar {
  const newSidebar: NewSidebar = { data: [] };

  oldSidebar.index.forEach((key) => {
    const item = oldSidebar.data[key];
    const url = item.url;
    let type: "extension" | "static" | "web";
    const id = key;
    let width = item.width || 0;
    const userContextId = item.usercontext || null;
    const zoomLevel = item.zoomLevel || null;

    if (url.startsWith("extension")) {
      type = "extension";
      width = width || 450;
    } else if (url.startsWith("floorp//")) {
      type = "static";
    } else {
      type = "web";
    }

    newSidebar.data.push({
      id,
      type,
      width,
      url,
      userContextId,
      zoomLevel,
    });
  });

  return newSidebar;
}

// ---------------------------------------------------------------------------
// Trome preset migrations: each runs once per profile, marked by a pref, so a
// later change by the user is never undone.
// ---------------------------------------------------------------------------

/** messenger.com closed in April 2026 and redirects here. */
export const MESSENGER_URL = "https://www.facebook.com/messages/";
export const MESSENGER_URL_MIGRATION_PREF = "trome.migration.messengerUrl.v1";
export const KEEP_ALIVE_CHAT_MIGRATION_PREF =
  "trome.migration.keepAliveChat.v1";

const MESSENGER_HOSTS = new Set(["www.messenger.com", "messenger.com"]);
/** Preset panels whose old default was to sleep, now kept awake. */
const KEEP_ALIVE_CHAT_IDS = new Set(["social-gmail", "social-slack"]);

type PresetMigrationResult = { panels: Panel[]; changed: boolean };

/** Saved data may hold anything; only objects are panels. */
function isPanelRecord(value: unknown): value is Panel {
  return typeof value === "object" && value !== null;
}

/** The old preset Messenger URL, as given: the site root, nothing more. */
function isOldMessengerHome(url: string | null | undefined): boolean {
  try {
    const parsed = new URL(url ?? "");
    return MESSENGER_HOSTS.has(parsed.hostname) && parsed.pathname === "/" &&
      !parsed.search && !parsed.hash;
  } catch {
    return false;
  }
}

/**
 * Point Messenger panels still on the old messenger.com home at Facebook's
 * messages page. A messenger.com URL the user chose (a chat, a path) stays.
 */
export function migrateMessengerUrl(
  panels: readonly Panel[],
): PresetMigrationResult {
  let changed = false;
  const result = panels.map((panel) => {
    if (
      !isPanelRecord(panel) || panel.type !== "web" ||
      !isOldMessengerHome(panel.url)
    ) {
      return panel;
    }
    changed = true;
    return { ...panel, url: MESSENGER_URL };
  });
  return { panels: changed ? result : [...panels], changed };
}

/** Keep preset Gmail and Slack awake where they still have the old false. */
export function migrateKeepAliveChat(
  panels: readonly Panel[],
): PresetMigrationResult {
  let changed = false;
  const result = panels.map((panel) => {
    if (
      !isPanelRecord(panel) || !KEEP_ALIVE_CHAT_IDS.has(panel.id) ||
      panel.keepAlive !== false
    ) {
      return panel;
    }
    changed = true;
    return { ...panel, keepAlive: true };
  });
  return { panels: changed ? result : [...panels], changed };
}

type PresetPrefStore = {
  prefHasUserValue(name: string): boolean;
  getStringPref(name: string, fallback?: string): string;
  setStringPref(name: string, value: string): void;
  getBoolPref(name: string, fallback?: boolean): boolean;
  setBoolPref(name: string, value: boolean): void;
};

const PRESET_MIGRATIONS: ReadonlyArray<
  [pref: string, migrate: (panels: readonly Panel[]) => PresetMigrationResult]
> = [
  [MESSENGER_URL_MIGRATION_PREF, migrateMessengerUrl],
  [KEEP_ALIVE_CHAT_MIGRATION_PREF, migrateKeepAliveChat],
];

/**
 * Run the preset migrations not yet done on the saved panel data. A profile
 * on the defaults already has the new values; unreadable data is left for
 * the data loader to repair and the migrations are still marked done.
 */
export function migrateTromePresets(prefs: PresetPrefStore): void {
  const pending = PRESET_MIGRATIONS.filter(([pref]) =>
    !prefs.getBoolPref(pref, false)
  );
  if (pending.length === 0) return;

  const dataPref = PanelSidebarStaticNames.panelSidebarDataPrefName;
  let stored: { data?: unknown } | null = null;
  if (prefs.prefHasUserValue(dataPref)) {
    try {
      const value: unknown = JSON.parse(prefs.getStringPref(dataPref, ""));
      if (typeof value === "object" && value !== null) {
        stored = value as { data?: unknown };
      }
    } catch {
      stored = null;
    }
  }

  if (stored && Array.isArray(stored.data)) {
    let panels = stored.data as Panel[];
    let changed = false;
    for (const [, migrate] of pending) {
      const step = migrate(panels);
      panels = step.panels;
      changed ||= step.changed;
    }
    if (changed) {
      prefs.setStringPref(
        dataPref,
        JSON.stringify({ ...stored, data: panels }),
      );
    }
  }
  for (const [pref] of pending) prefs.setBoolPref(pref, true);
}
