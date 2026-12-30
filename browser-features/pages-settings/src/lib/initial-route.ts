/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** The page about:hub opens on when its hash names no page. */
export const DEFAULT_SETTINGS_ROUTE = "/trome";

/**
 * The first route of the settings router from `location.hash`: a deep link
 * ("#/features/performance") is kept, anything else opens the Trome page.
 */
export function initialSettingsRoute(hash: string): string {
  const route = hash.startsWith("#") ? hash.slice(1) : hash;
  return route.startsWith("/") && route !== "/"
    ? route
    : DEFAULT_SETTINGS_ROUTE;
}
