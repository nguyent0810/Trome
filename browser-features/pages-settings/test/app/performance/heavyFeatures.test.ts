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
  FEATURES_DISABLED_PREF,
  parseDisabledModules,
  withHeavyFeature,
} from "../../../src/app/performance/heavyFeatures.ts";

/**
 * The page only writes the modules the user turned off. The loader starts
 * every other module, so features added in a later version still load.
 */
function testPrefName(): void {
  assertEquals(
    FEATURES_DISABLED_PREF,
    "noraneko.features.disabled",
    "the pref the loader reads",
  );
}

/** The pref is a JSON array of loader module keys; junk reads as empty. */
function testParseDisabledModules(): void {
  assertStringArrayEqual(
    parseDisabledModules('["./split-view/index.ts"]'),
    ["./split-view/index.ts"],
    "a saved list",
  );
  assertStringArrayEqual(parseDisabledModules(null), [], "unset pref");
  assertStringArrayEqual(parseDisabledModules(""), [], "empty pref");
  assertStringArrayEqual(parseDisabledModules("{bad"), [], "broken JSON");
  assertStringArrayEqual(
    parseDisabledModules('{"common":[]}'),
    [],
    "not an array",
  );
  assertStringArrayEqual(
    parseDisabledModules('["./pwa/index.ts", 3, "./pwa/index.ts"]'),
    ["./pwa/index.ts"],
    "non-strings and repeats dropped",
  );
}

/** A heavy feature listed in the pref is off. */
function testDisabledHeavyFeatures(): void {
  assertStringArrayEqual(
    disabledHeavyFeatures(["./tab-stacks/index.ts", "./other/index.ts"]),
    ["tab-stacks"],
    "only known heavy features are reported",
  );
  assertStringArrayEqual(disabledHeavyFeatures([]), [], "nothing off");
}

/** Turning features off adds them; turning them on removes them. */
function testToggleHeavyFeature(): void {
  const off = withHeavyFeature([], "split-view", false);
  assertStringArrayEqual(off, ["./split-view/index.ts"], "split view added");

  const twoOff = withHeavyFeature(off, "pwa", false);
  assertStringArrayEqual(
    twoOff,
    ["./split-view/index.ts", "./pwa/index.ts"],
    "a second feature added",
  );
  assertStringArrayEqual(
    withHeavyFeature(twoOff, "pwa", false),
    twoOff,
    "turning off twice changes nothing",
  );

  assertStringArrayEqual(
    withHeavyFeature(twoOff, "split-view", true),
    ["./pwa/index.ts"],
    "split view removed again",
  );
  assertStringArrayEqual(
    withHeavyFeature(["./pwa/index.ts"], "pwa", true),
    [],
    "the last one removed leaves an empty list",
  );
  assertStringArrayEqual(
    withHeavyFeature(["./hand-added/index.ts"], "pwa", false),
    ["./hand-added/index.ts", "./pwa/index.ts"],
    "entries the page does not know are kept",
  );
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "disabled list pref name", fn: testPrefName },
    { name: "disabled lists are parsed safely", fn: testParseDisabledModules },
    { name: "disabled heavy features", fn: testDisabledHeavyFeatures },
    { name: "toggling a heavy feature", fn: testToggleHeavyFeature },
  ];

  await runTests("heavyFeatures.test.ts", tests);
}
