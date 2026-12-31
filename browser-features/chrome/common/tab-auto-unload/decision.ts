/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Which background tabs should go to sleep now.
 *
 * Pure: the caller reads every tab's state off Gecko, and this module only
 * weighs it. That keeps the rules testable without a browser window.
 */

import type {
  KeepAwakeReason,
  SleepDecisionInput,
  SleepMode,
  SleepPolicy,
  TabSleepState,
} from "./types.ts";
import { shouldExcludeUrl } from "./patterns.ts";

/**
 * Idle minutes before a tab sleeps on time alone, per mode. `null` means
 * time alone never puts a tab to sleep.
 */
const NORMAL_LIMIT_MINUTES: Record<SleepMode, number | null> = {
  saver: 10,
  balanced: 30,
  performance: null,
  custom: null,
};

/** Idle minutes before a tab may sleep while memory is short, per mode. */
const PRESSURE_LIMIT_MINUTES: Record<Exclude<SleepMode, "custom">, number> = {
  saver: 5,
  balanced: 10,
  performance: 10,
};

/**
 * Tabs put to sleep early per check while memory is short. Process memory
 * drops only some time after a discard, so one reading must not empty a
 * whole window.
 */
const MAX_PRESSURE_SLEEPS_PER_CHECK = 1;

/** Idle limit in ms that applies only while memory is short. */
function pressureLimitMs(policy: SleepPolicy): number {
  const minutes = policy.mode === "custom"
    ? policy.customInactiveMinutes
    : PRESSURE_LIMIT_MINUTES[policy.mode];
  return minutes * policy.minuteMs;
}

/**
 * States that keep a tab awake however long it sat idle, in the order they
 * are reported. The first group matches the NEVER_DISCARD criteria of Gecko's
 * TabUnloader (`about:unloads`); pinned, typed input and loading are Trome's
 * additions, after Chrome's Memory Saver exceptions. A site allowed to send
 * notifications never sleeps either: asleep, it would stay silent until
 * opened, which is the one thing a chat tab must not do.
 */
const PROTECTED_STATES: [keyof TabSleepState, KeepAwakeReason][] = [
  ["discarded", "asleep"],
  ["selected", "selected"],
  ["visible", "visible"],
  ["inSplitView", "splitView"],
  ["soundPlaying", "audio"],
  ["pictureInPicture", "pictureInPicture"],
  ["usingWebRTC", "webrtc"],
  ["privateBrowsing", "private"],
  ["undiscardable", "undiscardable"],
  ["pinned", "pinned"],
  ["hasUnsavedInput", "unsavedInput"],
  ["loading", "loading"],
  ["notificationsAllowed", "notifications"],
];

/** Why `tab` must stay awake for an idle limit of `limitMs`, or null. */
export function keepAwakeReason(
  tab: TabSleepState,
  policy: SleepPolicy,
  limitMs: number,
  now: number,
): KeepAwakeReason | null {
  for (const [state, reason] of PROTECTED_STATES) {
    if (tab[state] === true) {
      return reason;
    }
  }
  if (shouldExcludeUrl(tab.url, policy.alwaysAwake)) {
    return "alwaysAwake";
  }
  if (now - tab.lastAccessed < limitMs) {
    return "recentlyUsed";
  }
  return null;
}

/**
 * Keys of the tabs to put to sleep now.
 *
 * Every tab idle past the mode's normal limit sleeps, least recently used
 * first. While memory is short, the oldest tab past the shorter pressure
 * limit sleeps as well.
 */
export function selectTabsToSleep(input: SleepDecisionInput): string[] {
  const { policy, now } = input;
  const byAge = [...input.tabs].sort((a, b) => a.lastAccessed - b.lastAccessed);
  const sleeps = (tab: TabSleepState, limitMs: number) =>
    keepAwakeReason(tab, policy, limitMs, now) === null;

  const normalMinutes = NORMAL_LIMIT_MINUTES[policy.mode];
  const overdue = normalMinutes === null
    ? []
    : byAge.filter((tab) => sleeps(tab, normalMinutes * policy.minuteMs));

  if (!input.memoryPressure) {
    return overdue.map((tab) => tab.key);
  }

  const early = byAge
    .filter((tab) => !overdue.includes(tab))
    .filter((tab) => sleeps(tab, pressureLimitMs(policy)))
    .slice(0, MAX_PRESSURE_SLEEPS_PER_CHECK);
  return [...overdue, ...early].map((tab) => tab.key);
}

/** How often a window looks at its background tabs, in "minutes". */
const CHECK_INTERVAL_MINUTES = 1;

/**
 * Reasons that keep a tab awake until something the feature hears about
 * changes: pinning fires an event, the list and private mode come from
 * settings. A notification permission is rarely revoked, and only by the
 * user; the next tab event re-arms the timer then.
 * Every other reason can end silently, so it keeps the timer on.
 */
const LASTING_REASONS: ReadonlySet<KeepAwakeReason> = new Set([
  "asleep",
  "selected",
  "pinned",
  "private",
  "undiscardable",
  "alwaysAwake",
  "notifications",
]);

/**
 * When the window should look at its tabs again, or null to stop the timer:
 * the feature is off, or no background tab could ever fall asleep without an
 * event that re-arms the timer anyway.
 */
export function nextCheckDelayMs(input: {
  enabled: boolean;
  tabs: TabSleepState[];
  policy: SleepPolicy;
}): number | null {
  if (!input.enabled) {
    return null;
  }
  const watchable = input.tabs.some((tab) => {
    const reason = keepAwakeReason(tab, input.policy, 0, tab.lastAccessed);
    return reason === null || !LASTING_REASONS.has(reason);
  });
  return watchable ? CHECK_INTERVAL_MINUTES * input.policy.minuteMs : null;
}

/**
 * Whether a tab picked to sleep may still sleep, read again right before the
 * discard. The pressure limit is the shortest one, so a tab the user went
 * back to meanwhile fails it too.
 */
export function isStillSleepy(
  tab: TabSleepState,
  policy: SleepPolicy,
  now: number,
): boolean {
  return selectTabsToSleep({
    tabs: [tab],
    now,
    policy,
    memoryPressure: true,
  }).length === 1;
}
