/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Apps whose service worker shows notifications with no page open
 * ("pushWake") can sleep early: Firefox's push service, in the parent
 * process, wakes their service worker without the page. Telegram is the one
 * checked so far (its worker has a `push` handler that notifies when no
 * window claims the message); WhatsApp, Slack and Gmail have none and must
 * stay loaded to notify.
 *
 * While such an app sleeps, a push to its origin puts a dot on its button
 * (the message itself is never read), and its notification's click opens
 * the panel instead of a new tab. Trome never delays or hides the
 * notification the site shows.
 * Decisions are pure so tests can cover them.
 */

import type { Panel, Panels } from "./type.ts";

/** Minutes a hidden pushWake app stays loaded; 0 keeps the usual rules. */
export const PUSH_SLEEP_MINUTES_PREF = "trome.panel.pushSleepMinutes";
export const DEFAULT_PUSH_SLEEP_MINUTES = 5;

/**
 * Apps known to notify through their service worker alone. Facebook and
 * Zalo join only once a real message is seen to notify after unloading.
 */
const PUSH_WAKE_HOSTS: readonly string[] = ["web.telegram.org"];

function parse(spec: string | null | undefined): URL | null {
  if (!spec) return null;
  try {
    return new URL(spec);
  } catch {
    return null;
  }
}

/** The http(s) origin of an address, else null. */
export function scopeOrigin(spec: string | null | undefined): string | null {
  const url = parse(spec);
  return url && (url.protocol === "https:" || url.protocol === "http:")
    ? url.origin
    : null;
}

/** Whether a panel sleeps early and relies on push while it sleeps. */
export function isPushWake(panel: Panel | undefined): boolean {
  if (!panel || panel.type !== "web") return false;
  if (typeof panel.pushWake === "boolean") return panel.pushWake;
  const host = parse(panel.url)?.hostname;
  return !!host && PUSH_WAKE_HOSTS.includes(host);
}

/**
 * Longest delay honoured: a day. Larger values (a typo in about:config)
 * would overflow setTimeout's 32-bit delay and fire at once.
 */
export const MAX_SLEEP_MINUTES = 24 * 60;

/** Minutes to ms, at most MAX_SLEEP_MINUTES; 0 for off or invalid. */
export function minutesToMs(minutes: number): number {
  return Number.isFinite(minutes) && minutes > 0
    ? Math.min(minutes, MAX_SLEEP_MINUTES) * 60_000
    : 0;
}

export function pushSleepMs(minutes: number): number {
  return minutesToMs(minutes);
}

/** Hidden apps that real low memory may unload. */
export function mayFreeOnLowMemory(
  panel: Panel | undefined,
  selectedPanelId: string | null,
): boolean {
  return !!panel && panel.type === "web" && panel.id !== selectedPanelId &&
    (panel.keepAlive !== true || isPushWake(panel));
}

function servesOrigin(
  panel: Panel,
  origin: string,
  userContextId: number,
): boolean {
  return panel.type === "web" && scopeOrigin(panel.url) === origin &&
    (panel.userContextId ?? 0) === userContextId;
}

/**
 * Sleeping panels a push to `scope` (a service worker scope) belongs to:
 * same origin, same container. A loaded page reports unread itself.
 */
export function panelsWokenByPush(
  panels: Panels,
  scope: string,
  userContextId: number,
  isLoaded: (panelId: string) => boolean,
): string[] {
  const origin = scopeOrigin(scope);
  if (!origin) return [];
  return panels
    .filter((panel) =>
      servesOrigin(panel, origin, userContextId) && !isLoaded(panel.id)
    )
    .map((panel) => panel.id);
}

/**
 * The panel a service worker's `clients.openWindow` belongs to, or null to
 * open a tab as usual. A loaded panel first (Facebook and Messenger share
 * a site), else the first in rail order.
 */
export function panelForOpenWindow(
  panels: Panels,
  origin: string,
  userContextId: number,
  isLoaded: (panelId: string) => boolean,
): string | null {
  const matching = panels.filter((panel) =>
    servesOrigin(panel, origin, userContextId)
  );
  return (matching.find((panel) => isLoaded(panel.id)) ?? matching[0])?.id ??
    null;
}
