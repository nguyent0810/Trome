/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Which web panels stay loaded. Hidden panels unload after a while unless
 * the user keeps them running; kept panels the user has used before load
 * shortly after startup, so their messages arrive without opening them.
 * Decisions are pure so tests can cover them; panel-sidebar.tsx acts on them.
 */

import type { Panel, Panels, PanelSidebarConfig } from "./type.ts";

/** JSON array of the ids of web panels the user has opened at least once. */
export const OPENED_PANELS_PREF = "floorp.panelSidebar.openedPanels";

export const DEFAULT_IDLE_UNLOAD_MINUTES = 10;
/** Choices offered in Settings; 0 never unloads. */
export const IDLE_UNLOAD_CHOICES = [0, 5, 10, 30, 60] as const;

export const STARTUP_PRELOAD_DELAY_MS = 8000;
export const STARTUP_PRELOAD_STAGGER_MS = 1500;

/**
 * New profiles start with DEFAULT_IDLE_UNLOAD_MINUTES (see default-prerf.ts).
 * A config saved before the setting existed has no value and keeps panels
 * loaded, as it always did: its chat panels have no keepAlive flag.
 */
export function idleUnloadMs(config: PanelSidebarConfig): number {
  const minutes = config.idleUnloadMinutes ?? 0;
  return Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : 0;
}

/** Whether a hidden panel may be unloaded to free memory. */
export function mayUnloadInBackground(
  panel: Panel | undefined,
  selectedPanelId: string | null,
): boolean {
  return !!panel && panel.type === "web" && panel.id !== selectedPanelId &&
    panel.keepAlive !== true;
}

/** Kept panels to load at startup: used before, in sidebar order. */
export function panelsToPreload(
  panels: Panels,
  opened: ReadonlySet<string>,
  loaded: ReadonlySet<string>,
): Panel[] {
  return panels.filter((panel) =>
    panel.type === "web" && panel.keepAlive === true && opened.has(panel.id) &&
    !loaded.has(panel.id)
  );
}

export function parseOpenedPanels(raw: string): Set<string> {
  try {
    const value: unknown = JSON.parse(raw);
    return new Set(
      Array.isArray(value)
        ? value.filter((id): id is string => typeof id === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

/** Opened ids still present in the sidebar, plus `id`. */
export function rememberOpenedPanel(
  opened: ReadonlySet<string>,
  id: string,
  panels: Panels,
): string[] {
  const existing = new Set(panels.map((panel) => panel.id));
  return [...new Set([...opened, id])].filter((each) => existing.has(each));
}
