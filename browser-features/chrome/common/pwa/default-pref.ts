/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import type { TPwaConfig } from "./type";
import { PWA_ENABLED_DEFAULT } from "#modules/common/feature-load-plan.ts";

/** Trome leaves web apps off; the loader does not import this module then. */
export const defaultEnabled = PWA_ENABLED_DEFAULT;

const defaultConfig: TPwaConfig = {
  showToolbar: true,
};

export const strDefaultConfig = JSON.stringify(defaultConfig);
