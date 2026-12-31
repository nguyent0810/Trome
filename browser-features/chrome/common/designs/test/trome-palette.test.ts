// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * "Đại Lâm Mộc" palette: every text/background pair meets WCAG AA, and the
 * CSS copies of the palette (chrome skin, shared page tokens, Trome Home)
 * still match libs/ui/palette.ts.
 */

import {
  BRAND,
  contrastPairs,
  contrastRatio,
  DARK,
  LIGHT,
  parseHex,
  type SchemePalette,
} from "#libs/ui/palette.ts";
import pagePaletteRaw from "#libs/ui/dai-lam-moc.css?raw";
import pageTokensRaw from "#libs/ui/tokens.css?raw";
import tromeStylesRaw from "@nora/skin/trome/css/trome.css?raw";
import homeStylesRaw from "../../../../pages-newtab/src/globals.css?raw";
import panelSidebarStylesRaw from "../../panel-sidebar/components/style.css?raw";
import {
  assert,
  assertEquals,
  runTests,
} from "../../../test/utils/test_harness.ts";

/** Lower-case and collapse whitespace so formatting does not matter. */
function normalize(css: string): string {
  return css.toLowerCase().replace(/\s+/g, " ");
}

function lightDark(key: keyof SchemePalette): string {
  return `light-dark(${LIGHT[key]}, ${DARK[key]})`.toLowerCase();
}

function testContrastMath(): void {
  assertEquals(
    contrastRatio("#000000", "#FFFFFF").toFixed(2),
    "21.00",
    "black on white is the maximum 21:1",
  );
  assertEquals(
    contrastRatio("#FFFFFF", "#FFFFFF").toFixed(2),
    "1.00",
    "a colour on itself is 1:1",
  );
  assertEquals(
    contrastRatio("#777", "#fff").toFixed(2),
    "4.48",
    "#777 on white is the classic just-below-AA grey",
  );
  assertEquals(
    parseHex("#1FA67A").join(","),
    "31,166,122",
    "hex parses to RGB",
  );
}

function testEveryPairMeetsAA(): void {
  const failures = contrastPairs()
    .map((pair) => ({ ...pair, ratio: contrastRatio(pair.fg, pair.bg) }))
    .filter((pair) => pair.ratio < pair.min)
    .map((pair) => `${pair.name}: ${pair.ratio.toFixed(2)} < ${pair.min}`);
  assertEquals(failures.join("; "), "", "every pair meets WCAG AA");
}

function testLightIsNotPureWhite(): void {
  for (const key of ["surface", "raised", "raised2"] as const) {
    assert(
      LIGHT[key].toUpperCase() !== "#FFFFFF",
      `light ${key} is a pale leaf cream, not pure white`,
    );
  }
}

function testChromeSkinMatchesPalette(): void {
  const css = normalize(tromeStylesRaw);
  const tokens: [string, keyof SchemePalette][] = [
    ["--trome-surface", "surface"],
    ["--trome-raised", "raised"],
    ["--trome-raised-2", "raised2"],
    ["--trome-tint", "tint"],
    ["--trome-text", "text"],
    ["--trome-text-muted", "muted"],
    ["--trome-accent", "accent"],
    ["--trome-on-accent", "onAccent"],
    ["--trome-accent-start", "gradientStart"],
    ["--trome-accent-end", "gradientEnd"],
  ];
  for (const [name, key] of tokens) {
    assert(
      css.includes(`${name}: ${lightDark(key)}`),
      `trome.css ${name} matches palette.ts ${key}`,
    );
  }
  assert(
    css.includes(`--trome-badge: ${BRAND.badge.toLowerCase()}`),
    "trome.css badge matches palette.ts",
  );
}

function testPagePaletteMatches(): void {
  const css = normalize(pagePaletteRaw);
  const tokens: [string, keyof SchemePalette][] = [
    ["--dlm-surface", "surface"],
    ["--dlm-raised", "raised"],
    ["--dlm-raised-2", "raised2"],
    ["--dlm-tint", "tint"],
    ["--dlm-text", "text"],
    ["--dlm-muted", "muted"],
    ["--dlm-accent", "accent"],
    ["--dlm-on-accent", "onAccent"],
    ["--dlm-control", "control"],
    ["--dlm-line", "line"],
    ["--dlm-gradient-start", "gradientStart"],
    ["--dlm-gradient-end", "gradientEnd"],
  ];
  for (const [name, key] of tokens) {
    assert(
      css.includes(`${name}: ${lightDark(key)}`),
      `dai-lam-moc.css ${name} matches palette.ts ${key}`,
    );
  }
  for (const [key, value] of Object.entries(BRAND)) {
    const name = key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    if (key === "badge") continue;
    assert(
      css.includes(`--dlm-${name}: ${value.toLowerCase()}`),
      `dai-lam-moc.css --dlm-${name} matches BRAND.${key}`,
    );
  }
}

function testPageTokensMatchPalette(): void {
  const css = normalize(pageTokensRaw);
  const tokens: [string, keyof SchemePalette][] = [
    ["--floorp-brand", "brand"],
    ["--floorp-brand-hover", "brandHover"],
    ["--trome-tint-strong", "tintStrong"],
    ["--floorp-switch-off", "switchOff"],
  ];
  for (const [name, key] of tokens) {
    assert(
      css.includes(`${name}: ${lightDark(key)}`),
      `tokens.css ${name} matches palette.ts ${key} (AA-checked)`,
    );
  }
}

function testPanelSidebarReadsTokens(): void {
  const css = normalize(panelSidebarStylesRaw);
  assert(
    css.includes("var(--trome-unread-bg,") &&
      css.includes("var(--trome-on-unread,"),
    "rail badges read --trome-unread-bg and --trome-on-unread",
  );
  assert(
    css.includes("var(--trome-accent,"),
    "rail focus mode and catalog read --trome-accent",
  );
  assert(
    normalize(tromeStylesRaw).includes("--trome-unread: var(--trome-badge)"),
    "the Trome skin defines --trome-unread from its badge colour",
  );
}

function testPagesUseSharedPalette(): void {
  assert(
    pageTokensRaw.includes('@import "./dai-lam-moc.css"'),
    "libs/ui/tokens.css builds on the shared palette",
  );
  assert(
    homeStylesRaw.includes("libs/ui/dai-lam-moc.css"),
    "Trome Home builds on the shared palette",
  );
}

function testOldGradientIsGone(): void {
  for (
    const [name, raw] of [
      ["trome.css", tromeStylesRaw],
      ["tokens.css", pageTokensRaw],
      ["dai-lam-moc.css", pagePaletteRaw],
      ["Trome Home globals.css", homeStylesRaw],
      ["panel-sidebar style.css", panelSidebarStylesRaw],
    ] as const
  ) {
    const css = raw.toLowerCase();
    for (const old of ["#0ea5a4", "#4f46e5", "#4338ca", "#2dd4bf"]) {
      assert(!css.includes(old), `${name} no longer uses ${old}`);
    }
  }
}

/**
 * Colours added for "Tán Rừng" (wave 5-8). They live in the chrome skin
 * only for now; every pair they draw is checked here.
 *
 * - `--trome-overlay`: floating layers (Hộp Tin, Ghé xem, palette) on dark
 *   "#15303C", light "#F9FCF8".
 * - `--trome-unread-bg` / `--trome-on-unread`: the unread count. White on
 *   the dark red "#E5484D" is only 3.9:1, so the dark scheme draws the
 *   number in the ground colour instead (4.5:1).
 */
const TAN_RUNG = {
  overlay: { light: "#F9FCF8", dark: "#15303C" },
  unreadBg: { light: "#C62B36", dark: "#E5484D" },
  onUnread: { light: "#FFFFFF", dark: "#0A1A24" },
} as const;

function testTanRungColoursMeetAA(): void {
  const failures: string[] = [];
  const check = (name: string, fg: string, bg: string, min: number) => {
    const ratio = contrastRatio(fg, bg);
    if (ratio < min) failures.push(`${name}: ${ratio.toFixed(2)} < ${min}`);
  };
  for (const [scheme, p] of [["light", LIGHT], ["dark", DARK]] as const) {
    const overlay = TAN_RUNG.overlay[scheme];
    check(`${scheme} text on overlay`, p.text, overlay, 4.5);
    check(`${scheme} muted on overlay`, p.muted, overlay, 4.5);
    check(`${scheme} accent on overlay`, p.accent, overlay, 4.5);
    check(`${scheme} control on overlay`, p.control, overlay, 3);
    const unread = TAN_RUNG.unreadBg[scheme];
    check(
      `${scheme} unread number`,
      TAN_RUNG.onUnread[scheme],
      unread,
      4.5,
    );
    for (
      const [bgName, bg] of [
        ["surface", p.surface],
        ["raised", p.raised],
        ["overlay", overlay],
      ] as const
    ) {
      check(`${scheme} unread badge on ${bgName}`, unread, bg, 3);
    }
  }
  assertEquals(failures.join("; "), "", "every new pair meets WCAG AA");
  assert(
    contrastRatio("#FFFFFF", TAN_RUNG.unreadBg.dark) < 4.5,
    "white on the dark unread red is below AA, hence the dark number",
  );
}

function testTanRungTokensInSkin(): void {
  const css = normalize(tromeStylesRaw);
  const tokens: [string, { light: string; dark: string }][] = [
    ["--trome-overlay", TAN_RUNG.overlay],
    ["--trome-unread-bg", TAN_RUNG.unreadBg],
    ["--trome-on-unread", TAN_RUNG.onUnread],
  ];
  for (const [name, pair] of tokens) {
    const value = `light-dark(${pair.light}, ${pair.dark})`.toLowerCase();
    assert(css.includes(`${name}: ${value}`), `trome.css ${name} = ${value}`);
  }
  assert(
    !/backdrop-filter\s*:/.test(css),
    "trome.css declares no backdrop-filter",
  );
}

export async function runAllTests(): Promise<void> {
  await runTests("trome-palette.test.ts", [
    { name: "contrast math follows WCAG 2", fn: testContrastMath },
    { name: "every palette pair meets WCAG AA", fn: testEveryPairMeetsAA },
    { name: "light scheme avoids pure white", fn: testLightIsNotPureWhite },
    {
      name: "chrome skin matches palette.ts",
      fn: testChromeSkinMatchesPalette,
    },
    { name: "page palette matches palette.ts", fn: testPagePaletteMatches },
    {
      name: "pages build on the shared palette",
      fn: testPagesUseSharedPalette,
    },
    { name: "page tokens match palette.ts", fn: testPageTokensMatchPalette },
    {
      name: "panel-sidebar sheet reads the Trome tokens",
      fn: testPanelSidebarReadsTokens,
    },
    { name: "the teal/indigo gradient is gone", fn: testOldGradientIsGone },
    { name: "Tán Rừng colours meet WCAG AA", fn: testTanRungColoursMeetAA },
    { name: "Tán Rừng tokens are in the skin", fn: testTanRungTokensInSkin },
  ]);
}
