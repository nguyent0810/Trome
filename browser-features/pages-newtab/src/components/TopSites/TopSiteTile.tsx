import type { MouseEvent } from "react";
import { PinIcon } from "lucide-react";
import type { PinnedSite, TopSite } from "./index.tsx";
import { TileIcon } from "../TromeHome/TileIcon.tsx";

// Only local icons (Places data: URLs, chrome:): a new tab never fetches
// favicons from the network.
const LOCAL_ICON = /^(?:data:image\/|chrome:|moz-icon:|blob:)/;

const TRUNCATE_TITLE_MAX = 18;
function truncateTopSiteTitle(
  title: string | undefined,
  max: number = TRUNCATE_TITLE_MAX,
): string {
  if (!title) return "";
  return title.length <= max ? title : title.slice(0, max - 1) + "…";
}

function localIcon(site: TopSite | PinnedSite): string {
  const candidates = [
    (site as TopSite).favicon,
    (site as TopSite).smallFavicon,
  ];
  return candidates.find((c): c is string => !!c && LOCAL_ICON.test(c)) ?? "";
}

function initial(site: TopSite | PinnedSite): string {
  const text = site.title ||
    (() => {
      try {
        return new URL(site.url).hostname.replace(/^www\./, "");
      } catch {
        return site.url;
      }
    })();
  return (text || "?").charAt(0).toUpperCase();
}

interface TopSiteTileProps {
  site: TopSite | PinnedSite;
  isPinned: boolean;
  isFirefoxMode: boolean;
  onContextMenu: (
    e: MouseEvent<HTMLAnchorElement>,
    site: TopSite | PinnedSite,
  ) => void;
}

export function TopSiteTile(
  { site, isPinned, isFirefoxMode, onContextMenu }: TopSiteTileProps,
) {
  const faviconUrl = localIcon(site);

  if (!isFirefoxMode) {
    // Trome Home: one low 44 px tile, icon beside the name.
    return (
      <a
        href={site.url}
        className="trome-quick-tile"
        onContextMenu={(e) => onContextMenu(e, site)}
        title={site.title}
      >
        <TileIcon icon={faviconUrl} label={initial(site)} size="tiny" />
        <span className="truncate">{site.title}</span>
        {isPinned && (
          <PinIcon
            className="w-3 h-3 trome-muted shrink-0 ml-auto"
            aria-hidden="true"
          />
        )}
      </a>
    );
  }

  return (
    <a
      key={site.url}
      href={site.url}
      className="trome-tile group flex flex-col items-center gap-1.5 px-1 py-2 w-20"
      onContextMenu={(e) => onContextMenu(e, site)}
      title={site.title}
    >
      <div className="relative">
        <TileIcon icon={faviconUrl} label={initial(site)} />
        {isPinned && (
          <div className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full trome-surface flex items-center justify-center">
            <PinIcon className="w-3 h-3 trome-muted" />
          </div>
        )}
      </div>
      <span className="text-xs text-center leading-tight max-w-full truncate">
        {truncateTopSiteTitle(site.title)}
      </span>
    </a>
  );
}
