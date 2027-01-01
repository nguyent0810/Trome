/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Look of the Claude window (the window the OS API / Trome MCP works in):
 * style.css frames it in amber when the root carries `trome-claude-window`,
 * which ClaudeWindow.sys.mts sets.
 *
 * Cost in every other window: one stylesheet whose rules match nothing.
 * No listeners, no timers.
 */

import style from "./style.css?inline";
import { noraComponent, NoraComponentBase } from "#features-chrome/utils/base";
import { onCleanup } from "solid-js";

const STYLE_ID = "trome-claude-window-style";

@noraComponent(import.meta.hot)
export default class ClaudeWindowLook extends NoraComponentBase {
  init() {
    if (document.getElementById(STYLE_ID)) return;
    const el = document.createElement("style");
    el.id = STYLE_ID;
    el.textContent = style;
    document.head?.appendChild(el);
    onCleanup(() => el.remove());
  }
}
