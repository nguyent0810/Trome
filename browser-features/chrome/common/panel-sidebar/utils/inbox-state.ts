/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The Inbox ("Hộp Tin") of this window: whether it is open, the activity
 * times its order needs, and what arrived during a focus session ("Tĩnh").
 *
 * Everything follows the live states the rail already keeps (page titles
 * read when they change): no timer, no polling, no page is woken. When a
 * focus session ends with messages waiting, the Inbox opens once with a
 * summary per app, in the window the user is in.
 */

import { createEffect, createMemo, createSignal, on, untrack } from "solid-js";
import { createRootHMR } from "@nora/solid-xul";
import { panelLiveStates } from "./panel-live-state.ts";
import { panelRailSnapshot, rawRailSnapshot } from "./rail-snapshot.ts";
import { appMutes, isFocusMode } from "./focus-mode-state.ts";
import {
  EMPTY_ACTIVITY,
  pickLatestUnread,
  trackActivity,
} from "./inbox-model.ts";
import { focusPending } from "./focus-session.ts";
import type { FocusPendingApp, InboxActivity, UnreadState } from "./type.ts";

type InboxOpenRequest = {
  /** Apps that got messages during the focus session that just ended. */
  summary: FocusPendingApp[] | null;
  /**
   * Opened by the user (Alt+0, a click, the palette): take keyboard focus.
   * The summary that opens by itself when focus mode ends must not.
   */
  takeFocus: boolean;
};

const store = createRootHMR(() => {
  const [activity, setActivity] = createSignal<InboxActivity>(EMPTY_ACTIVITY);
  const [open, setOpen] = createSignal<InboxOpenRequest | null>(null);
  const [baseline, setBaseline] = createSignal<
    Record<string, UnreadState> | null
  >(null);
  return { activity, setActivity, open, setOpen, baseline, setBaseline };
}, import.meta.hot);

export const inboxActivity = (): InboxActivity => store.activity();

/** Null while closed; with `summary` when opened at the end of a focus session. */
export const inboxOpenRequest = (): InboxOpenRequest | null => store.open();

export function openInbox(
  summary: FocusPendingApp[] | null = null,
  takeFocus = summary === null,
): void {
  store.setOpen({ summary, takeFocus });
}

export function closeInbox(): void {
  store.setOpen(null);
}

export function toggleInbox(): void {
  if (store.open()) closeInbox();
  else openInbox();
}

/** Messages that arrived since focus mode turned on; null when it is off. */
export const focusPendingNow = createRootHMR(
  () =>
    createMemo(() => {
      const base = store.baseline();
      return isFocusMode() && base
        ? focusPending(base, rawRailSnapshot())
        : null;
    }),
  import.meta.hot,
);

/** The app whose unread arrived last, muted apps skipped; null if none. */
export function latestUnreadPanelId(): string | null {
  // Apps focus mode is holding back are skipped like muted ones.
  return pickLatestUnread(
    panelRailSnapshot(),
    store.activity(),
    appMutes(),
    Date.now(),
  );
}

function unreadOf(
  entries: { id: string; unreadCount: number; unreadDot: boolean }[],
): Record<string, UnreadState> {
  return Object.fromEntries(
    entries.map((e) => [e.id, { count: e.unreadCount, dot: e.unreadDot }]),
  );
}

/**
 * The user's front window. The minimized Claude window (attribute
 * "trome-claude-window") can be the window mediator's most recent window
 * until the user activates another one, so it is skipped here.
 */
function isWindowInFront(): boolean {
  try {
    const isClaude = (w: Window) =>
      w.document?.documentElement?.hasAttribute("trome-claude-window");
    const recent = Services.wm.getMostRecentWindow("navigator:browser") as
      | Window
      | null;
    if (recent && !isClaude(recent)) return recent === window;
    let newest: Window | null = null;
    for (const w of Services.wm.getEnumerator("navigator:browser")) {
      if (!w.closed && !isClaude(w)) newest = w;
    }
    return newest === window;
  } catch {
    return false;
  }
}

/** Follow live states and focus mode for the owning root's lifetime. */
export function watchInbox(): void {
  let previous = new Map<string, UnreadState>();
  createEffect(on(panelLiveStates, (states) => {
    const next = new Map<string, UnreadState>();
    for (const [id, state] of states) next.set(id, state.unread);
    store.setActivity(
      trackActivity(previous, next, untrack(store.activity), Date.now()),
    );
    previous = next;
  }));

  createEffect(on(isFocusMode, (focus, wasFocus) => {
    if (focus) {
      if (!untrack(store.baseline)) {
        store.setBaseline(unreadOf(untrack(rawRailSnapshot)));
      }
      return;
    }
    const base = untrack(store.baseline);
    store.setBaseline(null);
    if (wasFocus !== true || !base) return;
    const pending = focusPending(base, untrack(rawRailSnapshot));
    if (pending.apps.length > 0 && isWindowInFront()) {
      openInbox(pending.apps);
    }
  }));
}
