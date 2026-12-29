// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../chrome/test/utils/test_harness.ts";
import {
  FEATURE_GATES,
  featureNameOf,
  featuresNotLoaded,
  parseDisabledFeatures,
  planFeatureLoading,
  withoutDisabledFeatures,
} from "./feature-load-plan.ts";

const ALL = [
  "./workspaces/index.ts",
  "./mouse-gesture/index.ts",
  "./tab-stacks/index.ts",
  "./split-view/index.ts",
];

function prefs(values: Record<string, boolean>) {
  return (name: string, fallback: boolean) => values[name] ?? fallback;
}

function testOffFeaturesAreNotImported(): void {
  // Trome ships split view on (override.ini), the other two off.
  const plan = planFeatureLoading(
    ALL,
    FEATURE_GATES,
    prefs({ "browser.tabs.splitView.enabled": true }),
  );
  assertEquals(
    plan.now.join(","),
    "./workspaces/index.ts,./split-view/index.ts",
    "with Trome defaults only ungated and switched-on features load",
  );
  assertEquals(
    plan.later.map((entry) => entry.key).join(","),
    "./mouse-gesture/index.ts,./tab-stacks/index.ts",
    "switched-off features are held back",
  );
}

function testSwitchedOnFeaturesLoadAtStartup(): void {
  const plan = planFeatureLoading(
    ALL,
    FEATURE_GATES,
    prefs({
      "floorp.mousegesture.enabled": true,
      "floorp.tabstacks.enabled": true,
      "browser.tabs.splitView.enabled": true,
    }),
  );
  assertEquals(plan.now.length, 4, "every feature switched on loads");
  assertEquals(plan.later.length, 0, "nothing is held back");
}

function testSplitViewOffIsHeldBack(): void {
  const plan = planFeatureLoading(
    ALL,
    FEATURE_GATES,
    prefs({ "browser.tabs.splitView.enabled": false }),
  );
  assertEquals(
    plan.later.some((entry) => entry.key === "./split-view/index.ts"),
    true,
    "split view switched off upstream is not imported",
  );
}

function testOnlyLiveFeaturesWakeOnPrefChange(): void {
  const plan = planFeatureLoading(ALL, FEATURE_GATES, prefs({}));
  const live = plan.later.filter((entry) => entry.gate.live).map((e) => e.key);
  assertEquals(
    live.join(","),
    "./mouse-gesture/index.ts",
    "mouse gesture toggles live; tab stacks keep needing a restart",
  );
}

function testFeatureNameOf(): void {
  assertEquals(featureNameOf("./mouse-gesture/index.ts"), "mouse-gesture", "");
  assertEquals(featureNameOf("panel-sidebar"), "panel-sidebar", "bare name");
}

function testDisabledFeaturesAreSubtracted(): void {
  const disabled = parseDisabledFeatures(
    '["mouse-gesture","./tab-stacks/index.ts","no-such-feature"]',
  );
  assertEquals(
    withoutDisabledFeatures(ALL, disabled).join(","),
    "./workspaces/index.ts,./split-view/index.ts",
    "feature names and module keys are both accepted; unknown names ignored",
  );
}

function testBrokenDisabledPrefIsIgnored(): void {
  for (const raw of ["", "{", "{}", '"workspaces"', "null", "[1,null,{}]"]) {
    assertEquals(
      withoutDisabledFeatures(ALL, parseDisabledFeatures(raw)).length,
      ALL.length,
      `malformed value ${JSON.stringify(raw)} disables nothing`,
    );
  }
}

function testRequiredFeaturesCannotBeDisabled(): void {
  const disabled = parseDisabledFeatures(
    '["workspaces","./designs/index.ts","./overrides/index.ts","mouse-gesture"]',
  );
  assertEquals(
    withoutDisabledFeatures(
      [...ALL, "./designs/index.ts", "./overrides/index.ts"],
      disabled,
    ).join(","),
    "./workspaces/index.ts,./tab-stacks/index.ts,./split-view/index.ts," +
      "./designs/index.ts,./overrides/index.ts",
    "only optional features are removed; required ones keep loading",
  );
}

function testFeaturesNotLoadedCoversBothWaysOff(): void {
  // mouse-gesture switched off by its pref, split-view by the user.
  const listed = withoutDisabledFeatures(
    ALL,
    parseDisabledFeatures('["split-view"]'),
  );
  const plan = planFeatureLoading(listed, FEATURE_GATES, prefs({}));
  assertEquals(
    featuresNotLoaded(ALL, plan.now).join(","),
    "mouse-gesture,tab-stacks,split-view",
    "every feature that will not run in this window, by name",
  );
}

const tests: TestCase[] = [
  {
    name: "features not loaded covers pref-off and user-disabled",
    fn: testFeaturesNotLoadedCoversBothWaysOff,
  },
  {
    name: "required features cannot be disabled",
    fn: testRequiredFeaturesCannotBeDisabled,
  },
  {
    name: "noraneko.features.disabled is subtracted",
    fn: testDisabledFeaturesAreSubtracted,
  },
  {
    name: "a broken noraneko.features.disabled is ignored safely",
    fn: testBrokenDisabledPrefIsIgnored,
  },
  { name: "off features are not imported", fn: testOffFeaturesAreNotImported },
  {
    name: "switched-on features load at startup",
    fn: testSwitchedOnFeaturesLoadAtStartup,
  },
  { name: "split view off is held back", fn: testSplitViewOffIsHeldBack },
  {
    name: "only live features wake on pref change",
    fn: testOnlyLiveFeaturesWakeOnPrefChange,
  },
  { name: "feature name of a module key", fn: testFeatureNameOf },
];

export async function runAllTests(): Promise<void> {
  await runTests("feature-load-plan.test.ts", tests);
}
