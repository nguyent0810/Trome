import { useId } from "react";
import type { BrandProps, TromeMarkProps } from "./types.ts";
import {
  MARK_GLYPH_COLOR,
  MARK_GLYPH_PATH,
  MARK_GLYPH_SMALL_PATH,
  MARK_MIDRIB_PATH,
  MARK_RADIUS,
  MARK_STOPS,
} from "./trome-mark-paths.ts";

/**
 * Trome app icon, "Đại Lâm Mộc": a jade -> deep water rounded square with a
 * leaf-crossbar "T" whose stem coils like a fern fiddlehead. The geometry is
 * generated with the raster icons by tools/branding/make_trome_icons.py.
 */
export function TromeMark({ size = 32, title }: TromeMarkProps) {
  const gradientId = `trome-mark-${useId().replace(/:/g, "")}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 1024 1024"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
      style={{ flexShrink: 0, display: "block" }}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          {MARK_STOPS.map((stop) => (
            <stop
              key={stop.offset}
              offset={stop.offset}
              stopColor={stop.color}
            />
          ))}
        </linearGradient>
      </defs>
      <rect
        width="1024"
        height="1024"
        rx={MARK_RADIUS}
        fill={`url(#${gradientId})`}
      />
      <path
        d={size <= 32 ? MARK_GLYPH_SMALL_PATH : MARK_GLYPH_PATH}
        fill={MARK_GLYPH_COLOR}
      />
      {size >= 48 && <path d={MARK_MIDRIB_PATH} fill={`url(#${gradientId})`} />}
    </svg>
  );
}

/** Icon + "Trome" wordmark lockup used in page headers. */
export function TromeBrand({ onDark = false }: BrandProps) {
  return (
    <span
      role="img"
      aria-label="Trome"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "10px",
        color: onDark ? "#E8F3EE" : "var(--floorp-ink)",
        fontFamily: "var(--floorp-font)",
        fontSize: "22px",
        fontWeight: 700,
        letterSpacing: "-0.02em",
        lineHeight: 1,
        whiteSpace: "nowrap",
      }}
    >
      <TromeMark size={34} />
      <span aria-hidden="true">Trome</span>
    </span>
  );
}

/** @deprecated Historical name kept for call sites; renders the Trome lockup. */
export const FloorpBrand = TromeBrand;
