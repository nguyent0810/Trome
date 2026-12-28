import { useState } from "react";

/**
 * Square app/site icon. Falls back to the first letter when there is no
 * local icon or it fails to load (e.g. a chrome: icon on the dev server).
 */
export function TileIcon({ icon, label }: { icon: string; label: string }) {
  const [failed, setFailed] = useState(false);

  return (
    <span className="trome-icon flex items-center justify-center w-12 h-12 overflow-hidden">
      {icon && !failed
        ? (
          <img
            src={icon}
            alt=""
            className="w-7 h-7 object-contain"
            onError={() => setFailed(true)}
          />
        )
        : (
          <span className="text-lg font-semibold trome-accent-text">
            {(label.trim() || "?").charAt(0).toUpperCase()}
          </span>
        )}
    </span>
  );
}
