import { useState } from "react";

const SIZES = {
  // Grid tiles.
  large: { box: "w-12 h-12", img: "w-7 h-7", letter: "text-lg" },
  // Rows of the Home cards.
  small: { box: "w-8 h-8", img: "w-[18px] h-[18px]", letter: "text-sm" },
  // The 44 px quick links.
  tiny: { box: "w-6 h-6", img: "w-4 h-4", letter: "text-xs" },
} as const;

/**
 * Square app/site icon. Falls back to the first letter when there is no
 * local icon or it fails to load (e.g. a chrome: icon on the dev server).
 */
export function TileIcon(
  { icon, label, size = "large" }: {
    icon: string;
    label: string;
    size?: keyof typeof SIZES;
  },
) {
  const [failed, setFailed] = useState(false);
  const s = SIZES[size];

  return (
    <span
      className={`trome-icon flex items-center justify-center shrink-0 ${s.box} overflow-hidden`}
    >
      {icon && !failed
        ? (
          <img
            src={icon}
            alt=""
            className={`${s.img} object-contain`}
            onError={() => setFailed(true)}
          />
        )
        : (
          <span className={`${s.letter} font-semibold trome-accent-text`}>
            {(label.trim() || "?").charAt(0).toUpperCase()}
          </span>
        )}
    </span>
  );
}
