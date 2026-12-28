import { useId } from "react";
import type { BrandProps, TromeMarkProps } from "./types.ts";

/** Trome app icon: teal -> indigo rounded square with a white "T" bubble. */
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
          <stop offset="0" stopColor="#0ea5a4" />
          <stop offset="1" stopColor="#4f46e5" />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" rx="230" fill={`url(#${gradientId})`} />
      <rect x="170" y="190" width="684" height="550" rx="190" fill="#fff" />
      <path d="M300 700 250 880 470 730z" fill="#fff" />
      <rect
        x="330"
        y="300"
        width="364"
        height="100"
        rx="48"
        fill={`url(#${gradientId})`}
      />
      <rect
        x="462"
        y="330"
        width="100"
        height="310"
        rx="48"
        fill={`url(#${gradientId})`}
      />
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
        color: onDark ? "#fff" : "var(--floorp-ink)",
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
