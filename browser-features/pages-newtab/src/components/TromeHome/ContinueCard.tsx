// SPDX-License-Identifier: MPL-2.0

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { HistoryIcon } from "lucide-react";
import { TileIcon } from "./TileIcon.tsx";
import { fetchBrowserSnapshot, selectTab } from "./browserTabs.ts";
import { pickContinue, relativeTime } from "./continue.ts";
import type { ContinueItem } from "./types.ts";

/** Firefox tab group colour names → a swatch that reads on both themes. */
const GROUP_COLORS: Record<string, string> = {
  blue: "#3B82C4",
  purple: "#8A63C9",
  cyan: "#1F9AAE",
  orange: "#D9772B",
  yellow: "#C79A16",
  pink: "#D2558F",
  green: "#2F9A63",
  gray: "#6B7F78",
  red: "#D1343F",
};

/**
 * Recent tabs and tab groups. Read when the page is shown (load, or coming
 * back to this tab); nothing runs while it stays open or hidden.
 */
function useContinueItems(): ContinueItem[] | null {
  const [items, setItems] = useState<ContinueItem[] | null>(null);

  useEffect(() => {
    let disposed = false;
    const refresh = async () => {
      const snapshot = await fetchBrowserSnapshot();
      if (!disposed) setItems(snapshot ? pickContinue(snapshot) : null);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    if (document.visibilityState === "visible") void refresh();
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return items;
}

function When({ at }: { at: number }) {
  const { t } = useTranslation();
  if (!at) return null;
  const r = relativeTime(at, Date.now());
  return (
    <small className="ml-auto pl-2 text-[11px] trome-muted whitespace-nowrap">
      {t(`home.continue.time.${r.unit}`, { count: r.count })}
    </small>
  );
}

function Row({ item }: { item: ContinueItem }) {
  const { t } = useTranslation();

  if (item.kind === "group") {
    const label = item.label || t("home.continue.unnamedGroup");
    const tabs = t("home.continue.groupTabs", { count: item.tabCount });
    return (
      <button
        type="button"
        className="trome-row"
        aria-label={`${label}, ${tabs}`}
        onClick={() => void selectTab(item.focusKey)}
      >
        <span
          className="trome-group-swatch"
          style={{ background: GROUP_COLORS[item.color] ?? GROUP_COLORS.gray }}
          aria-hidden="true"
        >
          {item.tabCount}
        </span>
        <span className="min-w-0 truncate text-[13px]">
          <span className="font-semibold">{label}</span>
          <span className="trome-muted">{` · ${tabs}`}</span>
        </span>
        <When at={item.lastAccessed} />
      </button>
    );
  }

  return (
    <button
      type="button"
      className="trome-row"
      title={item.url}
      onClick={() => void selectTab(item.key)}
    >
      <TileIcon icon={item.icon} label={item.title} size="small" />
      <span className="min-w-0 truncate text-[13px]">{item.title}</span>
      <When at={item.lastAccessed} />
    </button>
  );
}

/** "Continue": tab groups and pages used recently in this window. */
export function ContinueCard() {
  const { t } = useTranslation();
  const items = useContinueItems();
  if (!items || items.length === 0) return null;

  return (
    <section className="trome-card" aria-labelledby="trome-continue">
      <h2 id="trome-continue" className="trome-card-title">
        <HistoryIcon className="w-4 h-4 trome-accent-text" aria-hidden="true" />
        {t("home.continue.title")}
      </h2>
      {items.map((item) => (
        <Row
          key={item.kind === "group" ? `g:${item.id}` : item.key}
          item={item}
        />
      ))}
    </section>
  );
}
