/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Heavy features the user can leave out of the browser window, written to
 * the loader's `noraneko.features.enabled` list. Pure.
 *
 * The pref holds the loader's own module keys, `{"common": ["./x/index.ts",
 * ...], "static": [...]}`; its default is `noraneko.features.all`. A module
 * missing from the list is not started, from the next restart on.
 *
 * Workspaces is deliberately not offered: with the module off, tabs of other
 * workspaces would stay hidden and workspace backups would stop. It has its
 * own switch on the Workspaces page, which handles both.
 */

import type { FeatureModules, HeavyFeature, HeavyFeatureId } from "./types.ts";

export const FEATURES_ENABLED_PREF = "noraneko.features.enabled";
export const FEATURES_ALL_PREF = "noraneko.features.all";

export const HEAVY_FEATURES: readonly HeavyFeature[] = [
  { id: "split-view", module: "./split-view/index.ts" },
  { id: "tab-stacks", module: "./tab-stacks/index.ts" },
  { id: "mouse-gesture", module: "./mouse-gesture/index.ts" },
  { id: "pwa", module: "./pwa/index.ts" },
  { id: "qr-code-generator", module: "./qr-code-generator/index.ts" },
];

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

/** Reads a loader module list, or null when the JSON is not one. */
export function parseFeatureModules(
  raw: string | null,
): FeatureModules | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const { common, static: statics } = parsed as Record<string, unknown>;
    if (!isStringArray(common) || !isStringArray(statics)) {
      return null;
    }
    return { common, static: statics };
  } catch {
    return null;
  }
}

/** Heavy features missing from the enabled list. Unknown turns none off. */
export function disabledHeavyFeatures(
  enabled: FeatureModules | null,
): HeavyFeatureId[] {
  if (!enabled) {
    return [];
  }
  return HEAVY_FEATURES
    .filter((feature) => !enabled.common.includes(feature.module))
    .map((feature) => feature.id);
}

/**
 * The enabled list with one heavy feature switched. Modules keep the order
 * of `all`, so turning a feature back on restores the loader's order.
 */
export function withHeavyFeature(
  all: FeatureModules,
  enabled: FeatureModules | null,
  id: HeavyFeatureId,
  on: boolean,
): FeatureModules {
  const base = enabled ?? all;
  const module = HEAVY_FEATURES.find((feature) => feature.id === id)?.module;
  return {
    common: all.common.filter((m) =>
      m === module ? on : base.common.includes(m)
    ),
    static: base.static,
  };
}
