// SPDX-License-Identifier: MPL-2.0

/** Version of the saved `floorp.newtab.configs` shape. */
export const NEWTAB_SETTINGS_VERSION = 1;

/** Pins Floorp shipped by default (a sponsor and its own docs). */
const FLOORP_DEFAULT_PINS = new Set([
  "https://www.cube-soft.jp/",
  "https://docs.floorp.app/docs/features/",
]);

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Bring saved settings up to the current version. Version 1 (Trome Home)
 * runs once on Floorp-era settings: Trome layout instead of the Firefox-like
 * one, no network photo background when it was the old "random" default,
 * and the sponsor/docs pins dropped. Later user choices are never touched.
 */
export function migrateNewTabSettings(
  raw: unknown,
): { settings: Obj; changed: boolean } {
  const saved: Obj = isObj(raw) ? raw : {};
  const version = typeof saved.version === "number" ? saved.version : 0;
  if (version >= NEWTAB_SETTINGS_VERSION) {
    return { settings: saved, changed: false };
  }

  const settings: Obj = { ...saved, version: NEWTAB_SETTINGS_VERSION };

  if (isObj(saved.components)) {
    settings.components = { ...saved.components, firefoxLayout: false };
  }
  if (isObj(saved.background) && saved.background.type === "random") {
    settings.background = { ...saved.background, type: "none" };
  }
  if (isObj(saved.topSites) && Array.isArray(saved.topSites.pinned)) {
    settings.topSites = {
      ...saved.topSites,
      pinned: saved.topSites.pinned.filter((pin) =>
        !(isObj(pin) && typeof pin.url === "string" &&
          FLOORP_DEFAULT_PINS.has(pin.url))
      ),
    };
  }
  return { settings, changed: true };
}
