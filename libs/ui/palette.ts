// SPDX-License-Identifier: MPL-2.0

/**
 * "Đại Lâm Mộc" (great forest wood): the Trome palette.
 *
 * Jade (Mộc, wood) is the leading colour, deep water blue (Thủy, which feeds
 * wood) is the ground. Large silver/white or metallic areas are avoided.
 *
 * This file is the single source of truth for the colour values. The CSS that
 * cannot import it (the chrome skin is injected as a raw string, the pages
 * use plain CSS variables) repeats the values; the colocated palette test
 * checks that every repeated value still matches this table and that every
 * text/background pair keeps WCAG AA contrast.
 */

/** Fixed brand colours, the same in light and dark. */
export const BRAND = {
  /** Jade, the leading Mộc colour. Decorative fills and gradients. */
  jade: "#1FA67A",
  /** Light jade: accents on dark surfaces. */
  jadeLight: "#5CD6A6",
  /** Deep jade: solid fills behind white text (>= 4.5:1). */
  jadeDeep: "#0E7553",
  /** Moss: deep wood green. */
  moss: "#0F3B2E",
  /** Deep water: the dark ground. */
  thuyDeep: "#0A1A24",
  /** Water glass: raised surfaces on the dark ground. */
  thuyGlass: "#10242F",
  /** Lake blue: the gradient's water end. */
  lake: "#2B8CB3",
  /** Deep lake: solid fills behind white text (>= 4.5:1). */
  lakeDeep: "#1A6788",
  /** Unread badges: a warm red (Hỏa, fed by Mộc) that keeps white text AA. */
  badge: "#D1343F",
} as const;

/** One colour scheme of the theme. */
export interface SchemePalette {
  /** Bars, toolbars and the page canvas. */
  surface: string;
  /** Cards, the selected tab, fields. */
  raised: string;
  /** Hover tint for raised items and the address field. */
  raised2: string;
  /** Selected item background (current nav entry, chosen option). */
  tint: string;
  /** Hairline dividers (decorative, no contrast requirement). */
  line: string;
  /** Body text. */
  text: string;
  /** Secondary text. */
  muted: string;
  /** Accent used for text, links, focus rings and indicators. */
  accent: string;
  /** Text drawn on top of `accent`. */
  onAccent: string;
  /** Gradient start and end for decorative accents (indicators, logo). */
  gradientStart: string;
  gradientEnd: string;
  /** Solid divider/control border (non-text, >= 3:1 on surface). */
  control: string;
  /** Solid brand fill behind white text (primary buttons, dialog accents);
   * also >= 3:1 against surface and raised as a UI part. */
  brand: string;
  brandHover: string;
  /** Stronger selected tint (chosen option); accent text stays AA. */
  tintStrong: string;
  /** Switch track when off (UI part, >= 3:1 on surface and raised). */
  switchOff: string;
}

export const DARK: SchemePalette = {
  // "Rừng đêm": the forest at night over deep water.
  surface: BRAND.thuyDeep,
  raised: BRAND.thuyGlass,
  raised2: "#163341",
  tint: "#123A33",
  line: "#20404A",
  text: "#E8F3EE",
  muted: "#9CBBB0",
  accent: BRAND.jadeLight,
  onAccent: "#06231A",
  gradientStart: BRAND.jadeLight,
  gradientEnd: "#4FB0D6",
  control: "#5E8279",
  brand: "#12845E",
  brandHover: "#11805C",
  tintStrong: "#194A40",
  switchOff: "#5E8279",
};

export const LIGHT: SchemePalette = {
  // "Lá non": young leaves, a pale green cream instead of pure white.
  surface: "#E6F0E9",
  raised: "#F6FAF5",
  raised2: "#EEF5EF",
  tint: "#D6EBDF",
  line: "#D2E2D8",
  text: "#0E2620",
  muted: "#46655B",
  accent: BRAND.jadeDeep,
  onAccent: "#FFFFFF",
  gradientStart: BRAND.jade,
  gradientEnd: BRAND.lake,
  control: "#6F8A81",
  brand: BRAND.jadeDeep,
  brandHover: "#0B5F43",
  tintStrong: "#C9EFD9",
  switchOff: "#6F8A81",
};

/** White text sits on these solid fills (primary buttons, badges). */
export const ON_WHITE_FILLS = [
  BRAND.jadeDeep,
  BRAND.lakeDeep,
  BRAND.badge,
] as const;

/** sRGB channel to linear light (WCAG 2.x). */
function linear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Parse `#rgb` or `#rrggbb`. */
export function parseHex(hex: string): [number, number, number] {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) throw new Error(`not a hex colour: ${hex}`);
  const digits = match[1].length === 3
    ? [...match[1]].map((d) => d + d).join("")
    : match[1];
  return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
}

/** WCAG relative luminance of a hex colour. */
export function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two hex colours, 1..21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** A foreground/background pair that must stay readable. */
export interface ContrastPair {
  name: string;
  fg: string;
  bg: string;
  /** 4.5 for body text, 3 for large text and UI parts. */
  min: number;
}

/** Every text/background pair the theme draws, per scheme. */
export function contrastPairs(): ContrastPair[] {
  const pairs: ContrastPair[] = [];
  for (const [scheme, p] of [["dark", DARK], ["light", LIGHT]] as const) {
    for (
      const [bgName, bg] of [
        ["surface", p.surface],
        ["raised", p.raised],
        ["raised2", p.raised2],
        ["tint", p.tint],
      ] as const
    ) {
      pairs.push(
        { name: `${scheme} text on ${bgName}`, fg: p.text, bg, min: 4.5 },
        { name: `${scheme} muted on ${bgName}`, fg: p.muted, bg, min: 4.5 },
        { name: `${scheme} accent on ${bgName}`, fg: p.accent, bg, min: 4.5 },
      );
      if (bgName !== "tint") {
        // Field borders and switches sit on bars and cards, not on tint.
        pairs.push({
          name: `${scheme} control on ${bgName}`,
          fg: p.control,
          bg,
          min: 3,
        });
      }
    }
    for (
      const [fillName, fill] of [
        ["brand", p.brand],
        ["brandHover", p.brandHover],
      ] as const
    ) {
      pairs.push({
        name: `${scheme} white on ${fillName}`,
        fg: "#FFFFFF",
        bg: fill,
        min: 4.5,
      });
    }
    for (
      const [bgName, bg] of [
        ["surface", p.surface],
        ["raised", p.raised],
      ] as const
    ) {
      pairs.push(
        { name: `${scheme} brand on ${bgName}`, fg: p.brand, bg, min: 3 },
        {
          name: `${scheme} switchOff on ${bgName}`,
          fg: p.switchOff,
          bg,
          min: 3,
        },
      );
    }
    pairs.push(
      {
        name: `${scheme} text on tintStrong`,
        fg: p.text,
        bg: p.tintStrong,
        min: 4.5,
      },
      {
        name: `${scheme} accent on tintStrong`,
        fg: p.accent,
        bg: p.tintStrong,
        min: 4.5,
      },
    );
    pairs.push({
      name: `${scheme} onAccent on accent`,
      fg: p.onAccent,
      bg: p.accent,
      min: 4.5,
    });
  }
  for (const fill of ON_WHITE_FILLS) {
    pairs.push({ name: `white on ${fill}`, fg: "#FFFFFF", bg: fill, min: 4.5 });
  }
  return pairs;
}
