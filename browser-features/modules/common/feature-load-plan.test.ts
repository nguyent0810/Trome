// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../chrome/test/utils/test_harness.ts";
import {
  DEFAULT_DISABLED_FEATURE_KEYS,
  FEATURE_GATES,
  featureNameOf,
  featuresNotLoaded,
  IDLE_FEATURES,
  isWidgetShownAtStartup,
  parseDisabledFeatures,
  planFeatureLoading,
  planStartupPhases,
  PWA_ENABLED_PREF,
  type StartupProbe,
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

function testWebAppsAreOffByDefault(): void {
  const keys = ["./workspaces/index.ts", "./pwa/index.ts"];
  const off = planFeatureLoading(keys, FEATURE_GATES, prefs({}));
  assertEquals(off.now.join(","), "./workspaces/index.ts", "pwa not imported");
  assertEquals(off.later[0]?.key, "./pwa/index.ts", "pwa is held back");
  assertEquals(off.later[0]?.gate.live, false, "turning it on needs a restart");
  const on = planFeatureLoading(
    keys,
    FEATURE_GATES,
    prefs({ [PWA_ENABLED_PREF]: true }),
  );
  assertEquals(on.now.length, 2, "the Hub switch brings web apps back");
}

function testQrCodeIsDisabledByDefault(): void {
  const keys = ["./workspaces/index.ts", "./qr-code-generator/index.ts"];
  const byDefault = parseDisabledFeatures(
    JSON.stringify(DEFAULT_DISABLED_FEATURE_KEYS),
  );
  assertEquals(
    withoutDisabledFeatures(keys, byDefault).join(","),
    "./workspaces/index.ts",
    "the default disabled list leaves the QR generator out",
  );
  assertEquals(
    withoutDisabledFeatures(keys, parseDisabledFeatures("[]")).length,
    2,
    "switching it on in Settings (an empty list) loads it again",
  );
}

function probe(
  placed: readonly string[],
  values: Record<string, boolean> = {},
): StartupProbe {
  return {
    isWidgetPlaced: (id) => placed.includes(id),
    readBool: (name, fallback) => values[name] ?? fallback,
  };
}

const PHASED = [
  "./workspaces/index.ts",
  "./qr-code-generator/index.ts",
  "./undo-closed-tab/index.ts",
  "./panel-sidebar/index.ts",
  "./statusbar/index.ts",
  "./context-menu/index.ts",
  "./profile-manager/index.ts",
];

function testSecondaryFeaturesWaitForIdle(): void {
  const plan = planStartupPhases(PHASED, IDLE_FEATURES, probe([]));
  assertEquals(
    plan.startup.join(","),
    "./workspaces/index.ts,./panel-sidebar/index.ts",
    "features visible in the first frame start with the window, in order",
  );
  assertEquals(
    plan.idle.join(","),
    "./qr-code-generator/index.ts,./undo-closed-tab/index.ts," +
      "./statusbar/index.ts,./context-menu/index.ts,./profile-manager/index.ts",
    "the rest start when the window is idle, in order",
  );
}

function testVisibleButtonsAndBarsStartWithTheWindow(): void {
  const plan = planStartupPhases(
    PHASED,
    IDLE_FEATURES,
    probe(["undo-closed-tab"], { "noraneko.statusbar.enable": true }),
  );
  assertEquals(
    plan.startup.join(","),
    "./workspaces/index.ts,./undo-closed-tab/index.ts," +
      "./panel-sidebar/index.ts,./statusbar/index.ts",
    "a placed toolbar button and a shown status bar do not pop in late",
  );
  assertEquals(
    plan.idle.join(","),
    "./qr-code-generator/index.ts,./context-menu/index.ts," +
      "./profile-manager/index.ts",
    "the profile button is not placed, so it still waits",
  );
}

function testWindowCriticalFeaturesAreNeverIdle(): void {
  for (
    const name of [
      "workspaces",
      "panel-sidebar",
      "keyboard-shortcut",
      "designs",
      "ui-custom",
      "tab",
      "tabbar",
      "modal-parent",
      "command-palette",
    ]
  ) {
    assertEquals(
      IDLE_FEATURES[name],
      undefined,
      `${name} must start with the window`,
    );
  }
}

function testWidgetVisibilityFromSavedState(): void {
  const state = JSON.stringify({
    placements: {
      "nav-bar": ["back-button", "undo-closed-tab"],
      "nora-statusbar": ["profile-manager-button"],
      "widget-overflow-fixed-list": ["qr-x"],
    },
    seen: ["undo-closed-tab", "profile-manager-button", "qr-x", "palette-x"],
  });
  const shown = (id: string, statusbarOn = false, raw = state) =>
    isWidgetShownAtStartup(raw, id, statusbarOn);
  assertEquals(shown("undo-closed-tab"), true, "in the nav bar");
  assertEquals(shown("profile-manager-button"), false, "status bar off");
  assertEquals(shown("profile-manager-button", true), true, "status bar on");
  assertEquals(shown("qr-x"), false, "overflow panel is hidden");
  assertEquals(shown("palette-x"), false, "seen but in the palette");
  assertEquals(shown("new-widget"), true, "unseen: goes to its default area");
  assertEquals(shown("undo-closed-tab", false, ""), true, "fresh profile");
  assertEquals(shown("undo-closed-tab", false, "{"), true, "broken state");
}

const tests: TestCase[] = [
  {
    name: "widget visibility comes from the saved toolbar state",
    fn: testWidgetVisibilityFromSavedState,
  },
  { name: "web apps are off by default", fn: testWebAppsAreOffByDefault },
  {
    name: "the QR generator is disabled by default",
    fn: testQrCodeIsDisabledByDefault,
  },
  {
    name: "secondary features wait for idle",
    fn: testSecondaryFeaturesWaitForIdle,
  },
  {
    name: "visible buttons and bars start with the window",
    fn: testVisibleButtonsAndBarsStartWithTheWindow,
  },
  {
    name: "window-critical features are never idle",
    fn: testWindowCriticalFeaturesAreNeverIdle,
  },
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
