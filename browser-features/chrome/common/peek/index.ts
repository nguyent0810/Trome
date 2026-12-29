// SPDX-License-Identifier: MPL-2.0

import { onCleanup } from "solid-js";
import {
  noraComponent,
  NoraComponentBase,
} from "#features-chrome/utils/base.ts";
import { closePeek, peekApiFor } from "./api.ts";
import type { PeekApi } from "./types.ts";

type PeekWindow = Window & { gTromePeek?: PeekApi };

/**
 * Peek ("Ghé xem"). Init only publishes `window.gTromePeek` (used by the
 * NRPeekLink actor for Alt+Click); the sheet itself is built on first use.
 */
@noraComponent(import.meta.hot)
export default class Peek extends NoraComponentBase {
  init(): void {
    const win = window as PeekWindow;
    win.gTromePeek = peekApiFor(win);
    onCleanup(() => {
      closePeek(win);
      delete win.gTromePeek;
    });
  }
}
