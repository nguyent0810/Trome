// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  builtAssetUrl,
  STATIC_PANEL_DATA,
  svgToDataUrl,
} from "../data/static-panels.ts";
import enUS from "#i18n/en-US/browser-chrome.json" with {
  type: "json",
};
import jaJP from "#i18n/ja-JP/browser-chrome.json" with {
  type: "json",
};
import viVN from "#i18n/vi-VN/browser-chrome.json" with {
  type: "json",
};
import {
  assert,
  assertEquals,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import {
  createStaticPanelOptions,
  HIDDEN_STATIC_PANELS,
} from "../utils/static-panel-options.ts";
import i18next from "i18next";
import { ensureLocaleLoaded } from "#i18n/config.ts";

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

function testStaticPanelDataExists(): void {
  assert(
    typeof STATIC_PANEL_DATA === "object" && STATIC_PANEL_DATA !== null,
    "STATIC_PANEL_DATA should be an object",
  );
}

function testBookmarksPanelExists(): void {
  const panel = STATIC_PANEL_DATA["floorp//bookmarks"];
  assert(panel !== undefined, "bookmarks panel should exist");
  assert(typeof panel.url === "string", "should have url");
  assert(typeof panel.icon === "string", "should have icon");
  assert(typeof panel.l10n === "string", "should have l10n key");
  assert(typeof panel.defaultWidth === "number", "should have defaultWidth");
}

function testHistoryPanelExists(): void {
  assert(
    STATIC_PANEL_DATA["floorp//history"] !== undefined,
    "history panel should exist",
  );
}

function testBmtPanelExists(): void {
  assert(
    STATIC_PANEL_DATA["floorp//bmt"] !== undefined,
    "BMT panel should exist",
  );
}

function testAllPanelsHaveRequiredFields(): void {
  for (const [key, panel] of Object.entries(STATIC_PANEL_DATA)) {
    assert(
      typeof panel.url === "string" && panel.url.length > 0,
      `${key}: url should be non-empty string`,
    );
    assert(
      typeof panel.icon === "string" && panel.icon.length > 0,
      `${key}: icon should be non-empty string`,
    );
    assert(
      typeof panel.l10n === "string" && panel.l10n.length > 0,
      `${key}: l10n should be non-empty string`,
    );
    assert(
      typeof panel.defaultWidth === "number" && panel.defaultWidth > 0,
      `${key}: defaultWidth should be positive number`,
    );
  }
}

function testPanelKeysStartWithFloorp(): void {
  for (const key of Object.keys(STATIC_PANEL_DATA)) {
    assert(
      key.startsWith("floorp//"),
      `panel key "${key}" should start with "floorp//"`,
    );
  }
}

function testDownloadsPanelHasDefaultFullZoom(): void {
  const panel = STATIC_PANEL_DATA["floorp//downloads"];
  assert(panel !== undefined, "downloads panel should exist");
  assertEquals(
    panel.defaultFullZoom,
    0.9,
    "downloads panel should use the compact default zoom",
  );
}

/**
 * Verify that the shared option generator maps each internal panel key to the
 * matching localized label in the source locales.
 */
async function testStaticPanelOptionsUseLocalizedLabels(): Promise<void> {
  // ja-JP is a lazy chunk since R6 (i18n/locale-catalog.ts); load it first.
  await ensureLocaleLoaded("ja-JP");
  const cases = [
    {
      locale: "en-US",
      bundle: enUS.panelSidebar.modal
        .staticPanels as unknown as Record<string, unknown>,
    },
    {
      locale: "ja-JP",
      bundle: jaJP.panelSidebar.modal
        .staticPanels as unknown as Record<string, unknown>,
    },
  ];

  for (const { locale, bundle } of cases) {
    const fixedT = i18next.getFixedT(locale);
    const options = createStaticPanelOptions((key, options) =>
      fixedT(key, options)
    );
    const labelsByValue = new Map(
      options.map((option) => [option.value, option.label]),
    );

    for (const [key, panel] of Object.entries(STATIC_PANEL_DATA)) {
      if (HIDDEN_STATIC_PANELS.has(key)) continue;
      const expected = bundle[panel.l10n];
      assert(
        labelsByValue.get(key) === expected,
        `${locale}: ${key} should use the localized label for ${panel.l10n}`,
      );
    }
  }
}

/**
 * Verify the default translation path used by the add-panel dialog, without
 * replacing the translation function with a locale-specific test double.
 */
function testStaticPanelOptionsUseDefaultTranslation(): void {
  const options = createStaticPanelOptions();
  const labelsByValue = new Map(
    options.map((option) => [option.value, option.label]),
  );
  const localizedLabels = new Set([
    ...Object.values(
      enUS.panelSidebar.modal.staticPanels as unknown as Record<
        string,
        string
      >,
    ),
    ...Object.values(
      jaJP.panelSidebar.modal.staticPanels as unknown as Record<
        string,
        string
      >,
    ),
    ...Object.values(
      viVN.panelSidebar.modal.staticPanels as unknown as Record<
        string,
        string
      >,
    ),
  ]);

  for (const [key, panel] of Object.entries(STATIC_PANEL_DATA)) {
    if (HIDDEN_STATIC_PANELS.has(key)) continue;
    const expected = i18next.t(
      `panelSidebar.modal.staticPanels.${panel.l10n}`,
      {
        defaultValue: panel.l10n,
      },
    );
    assert(
      labelsByValue.get(key) === expected,
      `${key} should use the default localized label for ${panel.l10n}`,
    );
    assert(
      localizedLabels.has(expected),
      `${key} should resolve to a localized label rather than a fallback key`,
    );
  }
}

function testStaticPanelL10nKeysHaveTranslations(): void {
  const bundles = [
    enUS.panelSidebar.modal.staticPanels as unknown as Record<string, unknown>,
    jaJP.panelSidebar.modal.staticPanels as unknown as Record<string, unknown>,
  ];

  const l10nKeys = new Set(
    Object.values(STATIC_PANEL_DATA).map((panel) => panel.l10n),
  );
  l10nKeys.add("floorp-os-sidebar");

  for (const l10nKey of l10nKeys) {
    for (const bundle of bundles) {
      const label = bundle[l10nKey];
      assert(
        typeof label === "string" && label.length > 0 && label !== l10nKey,
        `${l10nKey} should have a localized display label`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

function testSvgToDataUrl(): void {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg"><title>Trôme #1 50%</title></svg>';
  const url = svgToDataUrl(svg);
  const prefix = "data:image/svg+xml;charset=utf-8,";
  assert(url.startsWith(prefix), "SVG data URL");
  assertEquals(
    decodeURIComponent(url.slice(prefix.length)),
    svg,
    "markup survives, including non-ASCII, # and %",
  );
}

/** Floorp OS is never offered when adding an app, even when enabled. */
function testFloorpOsHiddenFromAddList(): void {
  const options = createStaticPanelOptions((key) => key, {
    ...STATIC_PANEL_DATA,
    "floorp//floorp-os": {
      url: "http://localhost:8081",
      icon: "",
      l10n: "floorp-os-sidebar",
      defaultWidth: 600,
    },
  });
  assert(
    !options.some((option) => option.value === "floorp//floorp-os"),
    "Floorp OS is not in the add-app list",
  );
  assert(
    options.some((option) => option.value === "floorp//bookmarks"),
    "other static panels are still offered",
  );
}

/**
 * Vite already puts `--base chrome://noraneko/content` into a `?url` import
 * of the build: used as-is, never prefixed a second time.
 */
function testBuiltAssetUrl(): void {
  assertEquals(
    builtAssetUrl("chrome://noraneko/content/assets/svg/os.svg"),
    "chrome://noraneko/content/assets/svg/os.svg",
    "an absolute URL from the build is kept",
  );
  assertEquals(
    builtAssetUrl("/assets/svg/os.svg"),
    "chrome://noraneko/content/assets/svg/os.svg",
    "a root-relative path is put under the chrome root",
  );
  assertEquals(
    builtAssetUrl("assets/svg/os.svg"),
    "chrome://noraneko/content/assets/svg/os.svg",
    "a relative path too",
  );
  const icon = STATIC_PANEL_DATA["floorp//floorp-os"]?.icon ?? "";
  assert(
    !/chrome:\/\/noraneko\/content.*chrome:/.test(icon),
    `the Floorp OS icon is not prefixed twice (${icon})`,
  );
}

export function runAllTests(): void {
  const tests: TestCase[] = [
    { name: "SVG to data URL", fn: testSvgToDataUrl },
    { name: "built asset URL", fn: testBuiltAssetUrl },
    { name: "STATIC_PANEL_DATA exists", fn: testStaticPanelDataExists },
    { name: "bookmarks panel", fn: testBookmarksPanelExists },
    { name: "history panel", fn: testHistoryPanelExists },
    {
      name: "downloads panel has default full zoom",
      fn: testDownloadsPanelHasDefaultFullZoom,
    },
    { name: "BMT panel", fn: testBmtPanelExists },
    {
      name: "Floorp OS hidden from the add-app list",
      fn: testFloorpOsHiddenFromAddList,
    },
    {
      name: "all panels have required fields",
      fn: testAllPanelsHaveRequiredFields,
    },
    {
      name: "panel keys start with floorp//",
      fn: testPanelKeysStartWithFloorp,
    },
    {
      name: "static panel options use localized labels",
      fn: testStaticPanelOptionsUseLocalizedLabels,
    },
    {
      name: "static panel options use default translation",
      fn: testStaticPanelOptionsUseDefaultTranslation,
    },
    {
      name: "static panel l10n keys have translations",
      fn: testStaticPanelL10nKeysHaveTranslations,
    },
  ];

  const failures: string[] = [];

  for (const test of tests) {
    try {
      test.fn();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${test.name}: ${message}`);
    }
  }

  if (failures.length > 0) {
    throw new Error(
      `panelSidebarStaticPanels.test.ts failures: ${failures.join(" | ")}`,
    );
  }
}
