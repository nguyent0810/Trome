import { useTranslation } from "react-i18next";
import { TileIcon } from "../TromeHome/TileIcon.tsx";
import { openSocialApp } from "./bridge.ts";
import type { SocialAppsView, SocialAppTile } from "./types.ts";

function AppTile({ tile }: { tile: SocialAppTile }) {
  const { t } = useTranslation();
  const unread = tile.badge
    ? tile.unreadCount > 99
      ? t("home.social.unreadOver99")
      : t("home.social.unreadCount", { count: tile.unreadCount })
    : tile.dot
    ? t("home.social.unreadNew")
    : "";
  const label = [tile.name, tile.container, unread].filter(Boolean).join(" · ");

  return (
    <button
      type="button"
      className="trome-tile group flex flex-col items-center gap-1.5 w-20 px-1 py-2"
      title={label}
      aria-label={label}
      onClick={() => void openSocialApp(tile.id)}
    >
      <span className="relative">
        <TileIcon icon={tile.icon} label={tile.name} />
        {tile.badge && (
          <span className="trome-badge absolute -top-1.5 -right-2 min-w-5 h-5 px-1.5 flex items-center justify-center text-[11px] font-semibold tabular-nums leading-none">
            {tile.badge}
          </span>
        )}
        {tile.dot && (
          <span className="trome-badge absolute -top-1 -right-1 w-3 h-3" />
        )}
      </span>
      <span className="text-xs font-medium max-w-full truncate">
        {tile.name}
      </span>
      {tile.container && (
        <span className="text-[10px] trome-muted max-w-full truncate -mt-1">
          {tile.container}
        </span>
      )}
    </button>
  );
}

/**
 * The user's social apps from the right-hand rail with live unread counts.
 * Off by default ("Waiting for you" replaces it); a Home setting brings it
 * back.
 */
export function SocialApps({ view }: { view: SocialAppsView }) {
  const { t } = useTranslation();
  const { available, tiles, total } = view;

  if (!available) return null;

  return (
    <section
      className="trome-surface w-full p-4"
      aria-labelledby="trome-social"
    >
      <div className="flex items-baseline justify-between px-1 mb-2">
        <h2 id="trome-social" className="text-sm font-semibold">
          {t("home.social.title")}
        </h2>
        {total > 0 && (
          <span className="text-xs font-semibold trome-accent-text">
            {t("home.social.totalUnread", { count: total })}
          </span>
        )}
      </div>
      {tiles.length > 0
        ? (
          <div className="flex flex-wrap gap-1">
            {tiles.map((tile) => <AppTile key={tile.id} tile={tile} />)}
          </div>
        )
        : (
          <p className="text-sm trome-muted px-1 py-2">
            {t("home.social.empty")}
          </p>
        )}
    </section>
  );
}
