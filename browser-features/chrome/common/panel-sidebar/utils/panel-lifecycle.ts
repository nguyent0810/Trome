/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Which web panels stay loaded. Hidden panels unload after a while unless
 * the user keeps them running; kept panels the user has used before load
 * when the browser is first idle, so their messages arrive without opening
 * them.
 * Decisions are pure so tests can cover them; panel-sidebar.tsx acts on them.
 */

import type { Panel, Panels, PanelSidebarConfig } from "./type.ts";
import { isPushWake, pushSleepMs } from "./push-wake.ts";

/** JSON array of the ids of web panels the user has opened at least once. */
export const OPENED_PANELS_PREF = "floorp.panelSidebar.openedPanels";

export const DEFAULT_IDLE_UNLOAD_MINUTES = 10;
/** Choices offered in Settings; 0 never unloads. */
export const IDLE_UNLOAD_CHOICES = [0, 5, 10, 30, 60] as const;

/**
 * Kept panels preload one by one when the browser is idle. A browser that is
 * never idle still loads each one after this long, so chat messages and
 * unread counts are never held back for long.
 */
export const PRELOAD_IDLE_TIMEOUT_MS = 10_000;
/**
 * A sidebar that mounts late (slow startup) delays the preload instead of
 * cancelling it: checked this often, for this long.
 */
export const PRELOAD_MOUNT_POLL_MS = 500;
export const PRELOAD_MOUNT_WAIT_MS = 120_000;

/**
 * `memory-pressure` data that should unload hidden panels. "heap-minimize"
 * is not one: idle reclaim and about:memory send it to trim heaps, and an
 * app reloaded from scratch afterwards costs more than it frees.
 */
export function unloadsOnMemoryPressure(data: string | null): boolean {
  return data === "low-memory" || data === "low-memory-ongoing";
}

/** What decides whether the selected panel can be seen. */
export interface PanelViewState {
  selectedId: string | null;
  /** The sidebar box is shown (not closed, not a retracted hover preview). */
  sidebarVisible: boolean;
  /** The browser window is minimized or fully covered. */
  windowHidden: boolean;
}

/**
 * Whether a panel is on screen. Panels out of view run like background tabs:
 * scripts, sockets and notifications go on, painting stops and timers slow.
 */
export function isPanelInView(panelId: string, view: PanelViewState): boolean {
  return view.selectedId === panelId && view.sidebarVisible &&
    !view.windowHidden;
}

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

/**
 * How long a hidden panel stays loaded, in ms; 0 keeps it. An app that
 * notifies through push sleeps after `pushSleepMinutes` even when kept
 * running; otherwise the ordinary idle delay applies to apps not kept. The
 * shorter delay wins.
 */
export function hiddenUnloadMs(
  panel: Panel | undefined,
  selectedPanelId: string | null,
  config: PanelSidebarConfig,
  pushSleepMinutes: number,
): number {
  if (!panel || panel.type !== "web" || panel.id === selectedPanelId) {
    return 0;
  }
  const delays = [
    isPushWake(panel) ? pushSleepMs(pushSleepMinutes) : 0,
    mayUnloadInBackground(panel, selectedPanelId) ? idleUnloadMs(config) : 0,
  ].filter((ms) => ms > 0);
  return delays.length ? Math.min(...delays) : 0;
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
