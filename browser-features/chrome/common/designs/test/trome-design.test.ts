// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * The Trome design, applied live in the browser window: its sheet loads, the
 * accent tokens resolve, the chrome shares one neutral surface, and the
 * hidden clutter stays out of the default toolbar.
 */

import { config, setConfig } from "../configs.ts";
import {
  assert,
  assertEquals,
  runTests,
} from "../../../test/utils/test_harness.ts";
import {
  TROME_CLEANUP_PREF,
  TROME_CLUTTER_WIDGETS,
} from "../utils/trome-toolbar-cleanup.ts";

const { AddonManager } = ChromeUtils.importESModule(
  "resource://gre/modules/AddonManager.sys.mjs",
) as {
  AddonManager: {
    getAddonByID(id: string): Promise<{ enable(): Promise<void> } | null>;
  };
};

async function waitFor(check: () => boolean, message: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!check()) {
    assert(Date.now() < deadline, message);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function style(element: Element): CSSStyleDeclaration {
  const computed = getComputedStyle(element);
  assert(computed, "connected element must have computed styles");
  return computed;
}

function rootVar(name: string): string {
  return style(document.documentElement).getPropertyValue(name).trim();
}

function tromeSheetLoaded(): boolean {
  return rootVar("--trome-radius") === "10px";
}

async function withTrome(test: () => Promise<void>): Promise<void> {
  const before = config();
  try {
    setConfig((prev) => ({
      ...prev,
      globalConfigs: { ...prev.globalConfigs, userInterface: "trome" },
    }));
    await waitFor(tromeSheetLoaded, "the trome sheet must load");
    await test();
  } finally {
    setConfig(before);
    if (before.globalConfigs.userInterface !== "trome") {
      await waitFor(
        () => !tromeSheetLoaded(),
        "switching away must unload the trome sheet",
      );
    }
  }
}

async function testAccentTokensResolve(): Promise<void> {
  await withTrome(() => {
    assert(
      rootVar("--trome-gradient").includes("linear-gradient"),
      "the accent gradient is defined",
    );
    assertEquals(
      rootVar("--focus-outline-color"),
      rootVar("--trome-accent"),
      "the focus ring uses the Trome accent",
    );
    return Promise.resolve();
  });
}

async function testChromeSharesOneSurface(): Promise<void> {
  await withTrome(() => {
    if (document.documentElement.hasAttribute("lwtheme")) {
      // A third-party theme keeps its own colors; nothing to compare.
      return Promise.resolve();
    }
    const navBar = document.getElementById("nav-bar");
    const browser = document.getElementById("browser");
    assert(navBar && browser, "nav-bar and #browser exist");
    assertEquals(
      style(navBar).backgroundColor,
      style(browser).backgroundColor,
      "nav-bar and #browser share the Trome surface",
    );
    return Promise.resolve();
  });
}

async function testUrlbarIsRounded(): Promise<void> {
  await withTrome(() => {
    const background = document.querySelector(
      "#urlbar > .urlbar-background",
    );
    assert(background, "the urlbar background exists");
    assertEquals(
      style(background).borderTopLeftRadius,
      "10px",
      "the urlbar uses the 10px Trome radius",
    );
    return Promise.resolve();
  });
}

async function testClutterRemovedOnceNotHidden(): Promise<void> {
  await withTrome(() => {
    const handled = Services.prefs.getStringPref(TROME_CLEANUP_PREF, "")
      .split(",");
    for (const id of TROME_CLUTTER_WIDGETS) {
      const button = document.getElementById(id);
      if (button) {
        assert(
          style(button).display !== "none",
          `${id} is never hidden by CSS (customize mode can show it)`,
        );
      }
      if (handled.includes(id) && button) {
        assert(
          button.closest("#nav-bar") === null,
          `${id} was taken out of the nav-bar by the one-time tidy-up`,
        );
      }
    }
    return Promise.resolve();
  });
}

const DEFAULT_THEME = "default-theme@mozilla.org";

/** The background actually visible behind `el`: its own or an ancestor's. */
function paintedBackground(el: Element): string {
  for (let node: Element | null = el; node; node = node.parentElement) {
    const color = style(node).backgroundColor;
    if (color && color !== "rgba(0, 0, 0, 0)" && color !== "transparent") {
      return color;
    }
  }
  return "rgba(0, 0, 0, 0)";
}

/** Enable a built-in theme and wait for the window to switch to it. */
async function useTheme(id: string): Promise<void> {
  const addon = await AddonManager.getAddonByID(id);
  assert(addon, `${id} is installed`);
  await addon.enable();
  await waitFor(
    () => document.documentElement.getAttribute("theme-effective-id") === id,
    `the window switches to ${id}`,
  );
}

/** The built-in Light and Dark themes get the Trome surface. */
async function testBuiltInThemesUseTromeSurface(): Promise<void> {
  const cases: [string, string][] = [
    ["firefox-compact-light@mozilla.org", "rgb(230, 240, 233)"],
    ["firefox-compact-dark@mozilla.org", "rgb(10, 26, 36)"],
  ];
  await withTrome(async () => {
    try {
      for (const [id, surface] of cases) {
        await useTheme(id);
        assert(
          !document.documentElement.hasAttribute("lwtheme"),
          `${id} is an in-app theme, not [lwtheme]`,
        );
        const navBar = document.getElementById("nav-bar");
        assert(navBar, "nav-bar exists");
        // With vertical tabs the nav-bar is transparent and the surface is
        // painted by an ancestor (the toolbox), so check what is visible.
        await waitFor(
          () => paintedBackground(navBar) === surface,
          `${id}: nav-bar shows the Trome surface ${surface}, got ${
            paintedBackground(navBar)
          }`,
        );
      }
    } finally {
      await useTheme(DEFAULT_THEME);
    }
  });
}

export async function runAllTests(): Promise<void> {
  await runTests("trome-design.test.ts", [
    { name: "trome accent tokens resolve", fn: testAccentTokensResolve },
    { name: "trome chrome shares one surface", fn: testChromeSharesOneSurface },
    { name: "trome urlbar is rounded", fn: testUrlbarIsRounded },
    {
      name: "trome removes clutter once instead of hiding it",
      fn: testClutterRemovedOnceNotHidden,
    },
    {
      name: "built-in Light/Dark themes use the Trome surface",
      fn: testBuiltInThemesUseTromeSurface,
    },
  ]);
}
