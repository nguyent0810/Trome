/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** Whether a tab sleeps, and the words that say so. Pure. */

/** The parts of a Gecko `<tab>` read here. */
export interface SleepTabLike {
  selected?: boolean;
  localName?: string;
  hasAttribute(name: string): boolean;
}

/**
 * A tab sleeps while it has no loaded page: Gecko marks it `pending`, both
 * after smart sleep or "Unload tab" and for tabs not restored yet. The
 * selected tab is being woken up, so it does not count.
 */
export function isTabAsleep(tab: SleepTabLike): boolean {
  return tab.hasAttribute("pending") && !tab.selected;
}

export function countSleepingTabs(tabs: Iterable<SleepTabLike>): number {
  let count = 0;
  for (const tab of tabs) {
    if (isTabAsleep(tab)) {
      count++;
    }
  }
  return count;
}

/** The tab tooltip (and accessible description) with the sleep hint. */
export function withSleepHint(
  tooltip: string,
  asleep: boolean,
  hint: string,
): string {
  if (!asleep || !hint || tooltip.endsWith(hint)) {
    return tooltip;
  }
  return tooltip ? `${tooltip}\n${hint}` : hint;
}

/**
 * The hint for Firefox's tab hover preview, which replaces the tooltip on
 * hover. `anchor` is the element the preview panel points at.
 */
export function previewHint(
  anchor: SleepTabLike | null | undefined,
  hint: string,
): string {
  return anchor?.localName === "tab" && isTabAsleep(anchor) ? hint : "";
}
