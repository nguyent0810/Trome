// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  assertStringArrayEqual,
  runTests,
  type TestCase,
} from "../../../../chrome/test/utils/test_harness.ts";
import {
  disabledHeavyFeatures,
  HEAVY_FEATURES,
  parseFeatureModules,
  withHeavyFeature,
} from "../../../src/app/performance/heavyFeatures.ts";

/** The loader's `noraneko.features.all`, trimmed to a few modules. */
const ALL = {
  common: [
    "./mouse-gesture/index.ts",
    "./panel-sidebar/index.ts",
    "./split-view/index.ts",
    "./tab-stacks/index.ts",
  ],
  static: ["./overrides/index.ts"],
};

/** The pref is JSON written by the loader; anything else reads as unknown. */
function testParseFeatureModules(): void {
  const parsed = parseFeatureModules(JSON.stringify(ALL));
  assertEquals(parsed?.common.length, 4, "common modules");
  assertEquals(parsed?.static[0], "./overrides/index.ts", "static modules");
  assertEquals(parseFeatureModules(""), null, "empty pref");
  assertEquals(parseFeatureModules("{bad"), null, "broken JSON");
  assertEquals(
    parseFeatureModules('{"common":"x","static":[]}'),
    null,
    "wrong shape",
  );
}

/** A heavy feature missing from the enabled list is off. */
function testDisabledHeavyFeatures(): void {
  assertStringArrayEqual(
    disabledHeavyFeatures({
      common: ["./panel-sidebar/index.ts", "./tab-stacks/index.ts"],
      static: [],
    }),
    HEAVY_FEATURES.map((feature) => feature.id).filter((id) =>
      id !== "tab-stacks"
    ),
    "every heavy feature but tab stacks is off",
  );
  assertStringArrayEqual(
    disabledHeavyFeatures(null),
    [],
    "an unreadable list turns nothing off",
  );
}

/**
 * Turning a feature off drops its module and keeps everything else; turning
 * it back on restores it in the loader's own order.
 */
function testToggleHeavyFeature(): void {
  const off = withHeavyFeature(ALL, ALL, "split-view", false);
  assertStringArrayEqual(
    off.common,
    [
      "./mouse-gesture/index.ts",
      "./panel-sidebar/index.ts",
      "./tab-stacks/index.ts",
    ],
    "split view removed",
  );
  assertStringArrayEqual(off.static, ALL.static, "static modules kept");

  const twoOff = withHeavyFeature(ALL, off, "mouse-gesture", false);
  assertStringArrayEqual(
    twoOff.common,
    ["./panel-sidebar/index.ts", "./tab-stacks/index.ts"],
    "a second feature removed, the first stays off",
  );

  const back = withHeavyFeature(ALL, twoOff, "split-view", true);
  assertStringArrayEqual(
    back.common,
    [
      "./panel-sidebar/index.ts",
      "./split-view/index.ts",
      "./tab-stacks/index.ts",
    ],
    "split view back in the loader's order",
  );
}

/** With no saved list yet, the loader's full list is the starting point. */
function testToggleFromDefault(): void {
  assertStringArrayEqual(
    withHeavyFeature(ALL, null, "tab-stacks", false).common,
    [
      "./mouse-gesture/index.ts",
      "./panel-sidebar/index.ts",
      "./split-view/index.ts",
    ],
    "starts from every module",
  );
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "feature lists are parsed safely", fn: testParseFeatureModules },
    { name: "disabled heavy features", fn: testDisabledHeavyFeatures },
    { name: "toggling a heavy feature", fn: testToggleHeavyFeature },
    { name: "toggling from the default", fn: testToggleFromDefault },
  ];

  await runTests("heavyFeatures.test.ts", tests);
}
