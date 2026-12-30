/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * While focus mode ("Tĩnh") is on, a small band at the bottom edge of the
 * page area: "Đang Tĩnh đến 17:15 · 7 tin đang chờ", with "Xem ngay" (the
 * Inbox) and "Kết thúc". A `status` region: read out, never focused. Not in
 * the DOM at all while focus mode is off.
 */

import { createSignal, Show } from "solid-js";
import { render } from "@nora/solid-xul";
import i18next from "i18next";
import { addI18nObserver } from "#i18n/config-browser-chrome.ts";
import {
  focusEndsAt,
  isFocusMode,
  stopFocusMode,
} from "../utils/focus-mode-state.ts";
import { focusPendingNow, openInbox } from "../utils/inbox-state.ts";
import { formatClock } from "../utils/inbox-format.ts";

const t = (key: string, options?: Record<string, unknown>): string =>
  i18next.t(`panelSidebar.focusBand.${key}`, options ?? {});

function FocusBand() {
  const [lang, setLang] = createSignal(0);
  addI18nObserver(() => setLang((n) => n + 1));

  const text = () => {
    lang();
    const until = focusEndsAt();
    const head = until === null
      ? t("on")
      : t("onUntil", { time: formatClock(until) });
    const pending = focusPendingNow();
    const tail = !pending || pending.apps.length === 0
      ? t("nothingYet")
      : pending.total > 0
      ? t("waiting", { count: pending.total })
      : t("activity");
    return `${head} · ${tail}`;
  };

  return (
    <div id="trome-focus-band" class="trome-focus-band" role="status">
      <span class="trome-focus-band-leaf" aria-hidden="true" />
      <span class="trome-focus-band-text">{text()}</span>
      <button
        type="button"
        class="trome-focus-band-button"
        onClick={() => openInbox()}
      >
        {(lang(), t("show"))}
      </button>
      <button
        type="button"
        class="trome-focus-band-button"
        onClick={() => stopFocusMode()}
      >
        {(lang(), t("end"))}
      </button>
    </div>
  );
}

export function renderFocusBand(): void {
  const tabbox = document?.getElementById("tabbrowser-tabbox");
  if (!tabbox) return;
  render(
    () => (
      <Show when={isFocusMode()}>
        <FocusBand />
      </Show>
    ),
    tabbox,
    { hotCtx: import.meta.hot },
  );
}
