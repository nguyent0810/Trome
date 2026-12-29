// SPDX-License-Identifier: MPL-2.0

import { useTranslation } from "react-i18next";
import { InboxIcon, MoonIcon } from "lucide-react";
import { TileIcon } from "../TromeHome/TileIcon.tsx";
import { inboxAvailable, openInbox } from "../TromeHome/inbox.ts";
import { openSocialApp } from "./bridge.ts";
import { waitingFor } from "./waiting.ts";
import type { SocialAppsView, WaitingRow } from "./types.ts";

function Row({ row }: { row: WaitingRow }) {
  const { t } = useTranslation();
  const status = row.kind === "asleep"
    ? t("home.waiting.asleep")
    : row.badge
    ? row.unreadCount > 99
      ? t("home.social.unreadOver99")
      : t("home.social.unreadCount", { count: row.unreadCount })
    : t("home.social.unreadNew");
  const detail = [row.container, status].filter(Boolean).join(" · ");
  const label = `${row.name}, ${detail}`;

  return (
    <button
      type="button"
      className={`trome-row ${row.kind === "asleep" ? "trome-row-asleep" : ""}`}
      title={row.kind === "asleep" ? t("home.waiting.asleepHint") : label}
      aria-label={label}
      onClick={() => void openSocialApp(row.id)}
    >
      <TileIcon icon={row.icon} label={row.name} size="small" />
      <span className="flex-1 min-w-0 text-left">
        <span className="block text-[13px] font-semibold truncate">
          {row.name}
        </span>
        <span className="flex items-center gap-1 text-xs trome-muted truncate">
          {row.kind === "asleep" && (
            <MoonIcon className="w-3 h-3 shrink-0" aria-hidden="true" />
          )}
          {detail}
        </span>
      </span>
      {row.kind === "unread" && row.badge && (
        <span className="trome-badge min-w-5 h-5 px-1.5 flex items-center justify-center text-[11px] font-semibold tabular-nums leading-none">
          {row.badge}
        </span>
      )}
      {row.kind === "unread" && row.dot && (
        <span className="trome-badge w-2.5 h-2.5" aria-hidden="true" />
      )}
    </button>
  );
}

/**
 * "Waiting for you": up to three apps with unread messages, opened on the
 * right-hand rail with a click. Reads the rail snapshot the page already
 * polls; never wakes a sleeping app.
 */
export function WaitingCard({ view }: { view: SocialAppsView }) {
  const { t } = useTranslation();
  // The Inbox is a sidebar feature that may be missing (a typeof check).
  const hasInbox = inboxAvailable();
  const { rows, hasUnread } = waitingFor(view);

  return (
    <section className="trome-card" aria-labelledby="trome-waiting">
      <div className="trome-card-head">
        <h2 id="trome-waiting" className="trome-card-title">
          <InboxIcon className="w-4 h-4 trome-accent-text" aria-hidden="true" />
          {t("home.waiting.title")}
        </h2>
        {hasInbox && (
          <button
            type="button"
            className="trome-card-link"
            onClick={openInbox}
          >
            {t("home.waiting.openInbox")} · Alt+0
          </button>
        )}
      </div>
      {view.tiles.length === 0
        ? <p className="text-sm trome-muted py-1.5">{t("home.social.empty")}</p>
        : !hasUnread && (
          <p className="text-sm trome-muted py-1.5">
            {t("home.waiting.none")}
          </p>
        )}
      {rows.map((row) => <Row key={row.id} row={row} />)}
    </section>
  );
}
