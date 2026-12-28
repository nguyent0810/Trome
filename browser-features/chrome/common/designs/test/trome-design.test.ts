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

async function testClutterIsHiddenFromNavBar(): Promise<void> {
  await withTrome(() => {
    for (const id of ["fxa-toolbar-menu-button", "undo-closed-tab"]) {
      const button = document.getElementById(id);
      if (!button || button.closest("#nav-bar") === null) continue;
      assertEquals(
        style(button).display,
        "none",
        `${id} is hidden from the default nav-bar`,
      );
    }
    return Promise.resolve();
  });
}

export async function runAllTests(): Promise<void> {
  await runTests("trome-design.test.ts", [
    { name: "trome accent tokens resolve", fn: testAccentTokensResolve },
    { name: "trome chrome shares one surface", fn: testChromeSharesOneSurface },
    { name: "trome urlbar is rounded", fn: testUrlbarIsRounded },
    {
      name: "trome hides clutter from the nav-bar",
      fn: testClutterIsHiddenFromNavBar,
    },
  ]);
}
