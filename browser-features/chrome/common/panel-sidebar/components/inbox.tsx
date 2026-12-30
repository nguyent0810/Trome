/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The Inbox ("Hộp Tin"): the button at the top of the app rail with the
 * total unread, and the dialog listing the apps waiting for the user,
 * newest first. Alt+0 opens and closes it, Enter or a click opens the app.
 *
 * Closed, it costs nothing but the button's badge: the list is built only
 * while the dialog is open. Sleeping apps are listed as asleep and are not
 * woken; their count is unknown until opened.
 */

import {
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js";
import { render } from "@nora/solid-xul";
import i18next from "i18next";
import { addI18nObserver } from "#i18n/config-browser-chrome.ts";
import { panelSidebarConfig } from "../data/data.ts";
import {
  appMutes,
  isFocusMode,
  muteApp,
  startFocusFor,
  stopFocusMode,
  unmuteApp,
} from "../utils/focus-mode-state.ts";
import { panelRailSnapshot, rawRailSnapshot } from "../utils/rail-snapshot.ts";
import {
  closeInbox,
  inboxActivity,
  inboxOpenRequest,
  latestUnreadPanelId,
  toggleInbox,
} from "../utils/inbox-state.ts";
import { buildInboxRows, inboxBadge } from "../utils/inbox-model.ts";
import { formatClock } from "../utils/inbox-format.ts";
import { morningMuteIsToday } from "../utils/app-mute.ts";
import { formatBadge } from "../utils/unread-badge.ts";
import { peekApiOf } from "../utils/panel-link-peek.ts";
import type { CPanelSidebar } from "./panel-sidebar.tsx";
import type { InboxRow, MuteDuration } from "../utils/type.ts";

export const INBOX_BUTTON_ID = "panel-sidebar-inbox";
export const INBOX_POPUP_ID = "trome-inbox";
/** Quick focus offered in the Inbox header. */
const HEADER_FOCUS_MINUTES = 45;

const t = (key: string, options?: Record<string, unknown>): string =>
  i18next.t(`panelSidebar.inbox.${key}`, options ?? {});

/** Unread of apps that are neither muted nor hushed by focus mode. */
const buttonBadge = () =>
  inboxBadge(panelRailSnapshot(), appMutes(), Date.now());

/** Top of the app rail: the Inbox with the total unread. */
export function InboxButton() {
  const [lang, setLang] = createSignal(0);
  addI18nObserver(() => setLang((n) => n + 1));
  const badge = () => formatBadge(buttonBadge());
  const label = () => {
    lang();
    const { count, dot } = buttonBadge();
    return count > 0
      ? t("buttonCount", { count })
      : dot
      ? t("buttonDot")
      : t("button");
  };
  return (
    <div
      id={INBOX_BUTTON_ID}
      class="panel-sidebar-panel trome-inbox-button"
      role="button"
      tabindex={0}
      aria-haspopup="dialog"
      aria-expanded={inboxOpenRequest() !== null}
      title={label()}
      aria-label={label()}
      onClick={() => toggleInbox()}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          toggleInbox();
        }
      }}
    >
      <Show when={badge()}>
        <span
          class="panel-sidebar-unread-badge"
          data-dot={buttonBadge().count === 0}
          aria-hidden="true"
        >
          {badge()}
        </span>
      </Show>
    </div>
  );
}

function rowMeta(row: InboxRow, added: number | undefined, now: number) {
  const parts: string[] = [];
  if (row.asleep) {
    parts.push(
      row.since === null
        ? t("asleep")
        : t("asleepSince", { time: formatClock(row.since, now) }),
    );
  } else if (added !== undefined) {
    parts.push(
      added > 0 ? t("addedInFocus", { count: added }) : t("newInFocus"),
    );
  } else {
    parts.push(
      row.count > 0 ? t("unread", { count: row.count }) : t("activity"),
    );
    if (row.since !== null) parts.push(formatClock(row.since, now));
  }
  if (row.mutedUntil === null) parts.push(t("mutedForever"));
  else if (row.mutedUntil !== undefined) {
    parts.push(t("mutedUntil", { time: formatClock(row.mutedUntil, now) }));
  }
  return parts.join(" · ");
}

function rowLabel(row: InboxRow, meta: string): string {
  const name = row.account ? `${row.name}, ${row.account}` : row.name;
  return `${name}, ${meta}`;
}

function InboxDialog(props: { ctx: CPanelSidebar }) {
  const [lang, setLang] = createSignal(0);
  addI18nObserver(() => setLang((n) => n + 1));
  const [selectedId, setSelectedId] = createSignal<string | null>(null);

  const summary = createMemo(() => {
    const apps = inboxOpenRequest()?.summary;
    return apps ? new Map(apps.map((a) => [a.id, a.added])) : null;
  });
  const now = () => Date.now();
  const rows = createMemo(() => {
    lang();
    const all = buildInboxRows(
      rawRailSnapshot(),
      inboxActivity(),
      appMutes(),
      now(),
    );
    const picked = summary();
    // After focus mode: the apps that got messages, then the others.
    return picked
      ? [
        ...all.filter((r) => picked.has(r.id)),
        ...all.filter((r) => !picked.has(r.id)),
      ]
      : all;
  });
  const total = () =>
    rows().reduce(
      (sum, row) => sum + (row.mutedUntil === undefined ? row.count : 0),
      0,
    );
  const selected = () =>
    rows().find((row) => row.id === selectedId()) ?? rows()[0] ?? null;

  const dialog = () => document?.getElementById(INBOX_POPUP_ID) ?? null;
  const rowButtons = (): HTMLElement[] => [
    ...(dialog()?.querySelectorAll<HTMLElement>(".trome-inbox-row") ?? []),
  ];
  const focusables = (): HTMLElement[] => [
    ...(dialog()?.querySelectorAll<HTMLElement>("button:not([disabled])") ??
      []),
  ];

  const openApp = (panelId: string) => {
    opened = true;
    closeInbox();
    props.ctx.openPanel(panelId);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") return; // see onWindowKeyDown
    if (event.key === "Tab") {
      // Keep keyboard focus inside the dialog.
      const items = focusables();
      if (items.length === 0) return;
      const index = items.indexOf(document.activeElement as HTMLElement);
      const next = event.shiftKey
        ? (index <= 0 ? items.length - 1 : index - 1)
        : (index === items.length - 1 ? 0 : index + 1);
      event.preventDefault();
      items[next]?.focus();
      return;
    }
    const buttons = rowButtons();
    const index = buttons.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    if (event.key === "ArrowDown") next = index < 0 ? 0 : index + 1;
    else if (event.key === "ArrowUp") next = index <= 0 ? 0 : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = buttons.length - 1;
    if (next === null || buttons.length === 0) return;
    event.preventDefault();
    buttons[Math.min(next, buttons.length - 1)]?.focus();
  };

  // Opened by Alt+0 or a click: give focus back where it was on closing,
  // unless an app was opened from here.
  let opened = false;
  const returnFocus = document.activeElement as HTMLElement | null;

  /** Esc: Peek first (it handles its own key), then the Inbox. */
  const onWindowKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (peekApiOf(window)?.isPeekOpen?.()) return;
    event.preventDefault();
    event.stopPropagation();
    closeInbox();
  };
  /** A click outside the Inbox (and its button) closes it. */
  const onWindowMouseDown = (event: MouseEvent) => {
    const target = event.composedTarget as Node | null ?? event.target as Node;
    if (dialog()?.contains(target)) return;
    if (document.getElementById(INBOX_BUTTON_ID)?.contains(target)) return;
    closeInbox();
  };
  onMount(() => {
    globalThis.addEventListener("keydown", onWindowKeyDown, true);
    globalThis.addEventListener("mousedown", onWindowMouseDown, true);
    // Keyboard users land on the newest row (or the footer when empty).
    // Only when the user opened it: the end-of-focus summary opens by
    // itself and must not take the keyboard from what they are typing.
    if (inboxOpenRequest()?.takeFocus) {
      requestAnimationFrame(() =>
        (rowButtons()[0] ?? focusables()[0])?.focus()
      );
    }
  });
  onCleanup(() => {
    globalThis.removeEventListener("keydown", onWindowKeyDown, true);
    globalThis.removeEventListener("mousedown", onWindowMouseDown, true);
    if (!opened && returnFocus?.isConnected) returnFocus.focus();
  });

  const muteSelected = (duration: MuteDuration) => {
    const row = selected();
    if (row) muteApp(row.id, duration);
  };

  return (
    <div
      id={INBOX_POPUP_ID}
      class="trome-inbox"
      data-side={panelSidebarConfig().position_start ? "end" : "start"}
      role="dialog"
      aria-modal="true"
      aria-labelledby="trome-inbox-title"
      onKeyDown={onKeyDown}
    >
      <header class="trome-inbox-header">
        <span class="trome-inbox-icon" aria-hidden="true" />
        <h2 id="trome-inbox-title" class="trome-inbox-title">
          {(lang(), summary() ? t("summaryTitle") : t("title"))}
        </h2>
        <small class="trome-inbox-total">
          {(lang(), total() > 0 ? t("total", { count: total() }) : "")}
        </small>
        <button
          type="button"
          class="trome-inbox-header-action"
          onClick={() =>
            isFocusMode()
              ? stopFocusMode()
              : startFocusFor(HEADER_FOCUS_MINUTES)}
        >
          {(lang(),
            isFocusMode()
              ? t("endFocus")
              : t("startFocus", { minutes: HEADER_FOCUS_MINUTES }))}
        </button>
      </header>
      <Show when={!rows().some((row) => !row.asleep)}>
        <p class="trome-inbox-empty">{(lang(), t("empty"))}</p>
      </Show>
      <Show when={rows().length > 0}>
        <div class="trome-inbox-list" role="list">
          <For each={rows()}>
            {(row) => {
              const meta = () => rowMeta(row, summary()?.get(row.id), now());
              return (
                <button
                  type="button"
                  role="listitem"
                  class="trome-inbox-row"
                  data-panel-id={row.id}
                  data-asleep={row.asleep}
                  data-muted={row.mutedUntil !== undefined}
                  aria-label={rowLabel(row, meta())}
                  onFocus={() => setSelectedId(row.id)}
                  onMouseEnter={() => setSelectedId(row.id)}
                  onClick={() => openApp(row.id)}
                >
                  <img
                    class="trome-inbox-favicon"
                    src={`page-icon:${row.url}`}
                    width="16"
                    height="16"
                    alt=""
                  />
                  <span class="trome-inbox-text">
                    <span class="trome-inbox-name">
                      {row.name}
                      <Show when={row.account}>
                        <small class="trome-inbox-account">
                          {row.account}
                        </small>
                      </Show>
                    </span>
                    <span class="trome-inbox-meta">{meta()}</span>
                  </span>
                  <Show
                    when={!row.asleep}
                    fallback={
                      <span class="trome-inbox-moon" aria-hidden="true" />
                    }
                  >
                    <span
                      class="trome-inbox-count"
                      data-dot={row.count === 0}
                      aria-hidden="true"
                    >
                      {row.count > 0 ? formatBadge(row) : ""}
                    </span>
                  </Show>
                  <Show when={row.n !== null}>
                    <kbd class="trome-inbox-key" aria-hidden="true">
                      Alt+{row.n}
                    </kbd>
                  </Show>
                </button>
              );
            }}
          </For>
        </div>
      </Show>
      <footer class="trome-inbox-footer">
        <button
          type="button"
          class="trome-inbox-jump"
          disabled={latestUnreadPanelId() === null || undefined}
          onClick={() => {
            const id = latestUnreadPanelId();
            if (id) openApp(id);
          }}
        >
          {(lang(), t("jump"))}
          <kbd>Alt+U</kbd>
        </button>
        <Show when={selected()}>
          {(row) => (
            <Show
              when={row().mutedUntil === undefined}
              fallback={
                <button
                  type="button"
                  class="trome-inbox-mute"
                  onClick={() => unmuteApp(row().id)}
                >
                  {(lang(), t("unmute", { name: row().name }))}
                </button>
              }
            >
              <div
                class="trome-inbox-mute-group"
                role="group"
                aria-label={(lang(), t("muteLabel", { name: row().name }))}
              >
                <span class="trome-inbox-mute-label">
                  {(lang(), t("muteLabel", { name: row().name }))}
                </span>
                <button
                  type="button"
                  class="trome-inbox-mute"
                  onClick={() => muteSelected("hour")}
                >
                  {(lang(), t("muteHour"))}
                </button>
                <button
                  type="button"
                  class="trome-inbox-mute"
                  onClick={() => muteSelected("morning")}
                >
                  {(lang(),
                    t(
                      morningMuteIsToday(new Date())
                        ? "muteThisMorning"
                        : "muteMorning",
                    ))}
                </button>
                <button
                  type="button"
                  class="trome-inbox-mute"
                  onClick={() => muteSelected("forever")}
                >
                  {(lang(), t("muteForever"))}
                </button>
              </div>
            </Show>
          )}
        </Show>
      </footer>
    </div>
  );
}

/**
 * The Inbox floats at the top of the page area, on the rail's side. It is
 * part of the window (not a popup), so it is in the DOM only while open.
 */
export function renderInbox(ctx: CPanelSidebar): void {
  const tabbox = document?.getElementById("tabbrowser-tabbox");
  if (!tabbox) return;
  render(
    () => (
      <Show when={inboxOpenRequest()}>
        <InboxDialog ctx={ctx} />
      </Show>
    ),
    tabbox,
    { hotCtx: import.meta.hot },
  );
  onCleanup(() => closeInbox());
}
