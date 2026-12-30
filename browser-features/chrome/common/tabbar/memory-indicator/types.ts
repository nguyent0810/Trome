/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** What the memory line shows. */
export interface MemoryIndicatorInput {
  /** Resident memory of the whole browser in bytes, or -1 when unknown. */
  residentBytes: number;
  /** Tabs of this window that are unloaded. */
  sleepingTabs: number;
  /** Rail apps that are not loaded, or `null` without the rail. */
  sleepingApps: number | null;
}

/** i18next.t, or a stand-in in tests. */
export type Translate = (
  key: string,
  vars?: Record<string, string | number>,
) => string;

/** The part of a rail snapshot entry the memory line reads. */
export interface RailEntryLike {
  loaded: boolean;
}

/** When the memory line may ask the processes for their memory. */
export interface MeasureGate {
  /** The `trome.tabs.memoryIndicator` pref. */
  enabled: boolean;
  /** The window is the active (foreground) window. */
  windowActive: boolean;
  /** Vertical tabs are on and the tab column is expanded. */
  columnOpen: boolean;
}
