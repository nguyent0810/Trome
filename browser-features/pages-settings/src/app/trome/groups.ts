/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * What the "Trome" settings page shows: six groups of shortcuts to the
 * existing settings pages and switches for existing prefs. The switches are
 * wired in `switches.ts`; nothing here holds settings logic of its own.
 */

import type { TromeGroup, TromeItem, TromeSwitchId } from "./types.ts";

export type { TromeGroup, TromeItem, TromeSwitchId };

export const TROME_ROUTE = "/trome";

export const TROME_GROUPS: readonly TromeGroup[] = [
  {
    id: "appearance",
    items: [
      { kind: "switch", id: "verticalTabs" },
      { kind: "switch", id: "compactMode", optional: true },
      { kind: "link", id: "design", to: "/features/design" },
      {
        kind: "link",
        id: "chromeExtras",
        to: "/features/design/chrome-extras",
      },
    ],
  },
  {
    id: "apps",
    items: [
      { kind: "switch", id: "appRail" },
      { kind: "switch", id: "appSleepOnClose" },
      { kind: "switch", id: "pushSleep" },
      { kind: "link", id: "appRailSettings", to: "/features/sidebar" },
      { kind: "link", id: "importData", to: "about:home#import" },
    ],
  },
  {
    id: "notifications",
    items: [
      { kind: "switch", id: "peek", optional: true },
      { kind: "link", id: "focusShortcut", to: "/features/shortcuts" },
      {
        kind: "link",
        id: "siteNotifications",
        to: "about:preferences#privacy",
      },
    ],
  },
  {
    id: "memory",
    items: [
      { kind: "switch", id: "smartSleep" },
      { kind: "switch", id: "memoryIndicator" },
      { kind: "switch", id: "idleReclaim" },
      { kind: "link", id: "performance", to: "/features/performance" },
    ],
  },
  {
    id: "shortcuts",
    items: [
      { kind: "switch", id: "keyboardShortcuts" },
      { kind: "link", id: "shortcutEditor", to: "/features/shortcuts" },
      { kind: "link", id: "commandPalette", to: "/features/command-palette" },
    ],
  },
  {
    id: "typing",
    items: [
      { kind: "switch", id: "urlAutofill" },
      { kind: "link", id: "addressBar", to: "about:preferences#search" },
    ],
  },
];

/**
 * The items to draw. `values` holds what each switch read: `null` means its
 * pref does not exist, which hides an optional switch (a feature that is
 * not shipped yet). Before a value is read, shipped switches still show.
 */
export function visibleItems(
  group: TromeGroup,
  values: ReadonlyMap<TromeSwitchId, boolean | null>,
): TromeItem[] {
  return group.items.filter((item) =>
    item.kind !== "switch" || !item.optional ||
    typeof values.get(item.id) === "boolean"
  );
}
