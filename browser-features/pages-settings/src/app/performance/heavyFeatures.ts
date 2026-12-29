/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Heavy features the user can leave out of the browser window. Pure.
 *
 * The page writes only `noraneko.features.disabled`: a JSON array of the
 * loader's module keys the user turned off (`["./split-view/index.ts"]`, the
 * same keys as `noraneko.features.all.common`). The loader starts every
 * other module, from the next restart on, so features added in a later
 * version still load. The page never writes `noraneko.features.enabled`.
 *
 * Workspaces is deliberately not offered: with the module off, tabs of other
 * workspaces would stay hidden and workspace backups would stop. It has its
 * own switch on the Workspaces page, which handles both.
 */

import type { HeavyFeature, HeavyFeatureId } from "./types.ts";

export const FEATURES_DISABLED_PREF = "noraneko.features.disabled";

export const HEAVY_FEATURES: readonly HeavyFeature[] = [
  { id: "split-view", module: "./split-view/index.ts" },
  { id: "tab-stacks", module: "./tab-stacks/index.ts" },
  { id: "mouse-gesture", module: "./mouse-gesture/index.ts" },
  { id: "pwa", module: "./pwa/index.ts" },
  { id: "qr-code-generator", module: "./qr-code-generator/index.ts" },
];

/** Reads the disabled module list; anything else reads as empty. */
export function parseDisabledModules(raw: string | null): string[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return [
      ...new Set(parsed.filter((v): v is string => typeof v === "string")),
    ];
  } catch {
    return [];
  }
}

/** Heavy features in the disabled list. */
export function disabledHeavyFeatures(disabled: string[]): HeavyFeatureId[] {
  return HEAVY_FEATURES
    .filter((feature) => disabled.includes(feature.module))
    .map((feature) => feature.id);
}

/**
 * The disabled list with one heavy feature switched. Entries the page does
 * not know (added by hand or by a later version) are kept.
 */
export function withHeavyFeature(
  disabled: string[],
  id: HeavyFeatureId,
  on: boolean,
): string[] {
  const module = HEAVY_FEATURES.find((feature) => feature.id === id)?.module;
  if (!module) {
    return disabled;
  }
  const rest = disabled.filter((m) => m !== module);
  return on ? rest : [...rest, module];
}
