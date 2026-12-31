/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import i18next from "i18next";
import {
  STATIC_PANEL_DATA,
  type StaticPanelData,
} from "../data/static-panels.ts";
import type { TFormOption } from "#features-chrome/common/modal-parent/utils/type.ts";
import type { StaticPanelTranslate } from "./type.ts";

/**
 * Not offered when adding an app: Floorp OS is a Floorp service (a local
 * server) that Trome does not ship.
 */
export const HIDDEN_STATIC_PANELS: ReadonlySet<string> = new Set([
  "floorp//floorp-os",
]);

/**
 * Create dropdown options for static panels with localized display labels.
 * The option values remain internal panel keys because they are stored in
 * panel-sidebar preferences.
 *
 * Panels in HIDDEN_STATIC_PANELS are not offered; ones already on the rail
 * keep working.
 *
 * @param translate Translation function, injectable for locale-specific tests
 * @param data Static panels to offer, injectable for tests
 * @returns Static panel dropdown options
 */
export function createStaticPanelOptions(
  translate: StaticPanelTranslate = (key, options) => i18next.t(key, options),
  data: StaticPanelData = STATIC_PANEL_DATA,
): TFormOption[] {
  return Object.entries(data).filter(([key]) =>
    !HIDDEN_STATIC_PANELS.has(key)
  ).map(([key, panel]) => ({
    value: key,
    label: translate(`panelSidebar.modal.staticPanels.${panel.l10n}`, {
      defaultValue: panel.l10n,
    }),
    icon: "",
  }));
}
