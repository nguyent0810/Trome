// SPDX-License-Identifier: MPL-2.0

export type Rgb = { r: number; g: number; b: number };

function linear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2 relative luminance of an sRGB color with 0-255 channels. */
export function relativeLuminance({ r, g, b }: Rgb): number {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** Readable text color on a toolbar painted with `background`. */
export function textColorOn(background: Rgb): "black" | "white" {
  return relativeLuminance(background) >= 0.5 ? "black" : "white";
}
