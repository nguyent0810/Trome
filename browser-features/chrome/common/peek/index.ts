// SPDX-License-Identifier: MPL-2.0

import { onCleanup } from "solid-js";
import {
  noraComponent,
  NoraComponentBase,
} from "#features-chrome/utils/base.ts";
import { closePeek, peekApiFor, watchAltClicks } from "./api.ts";
import type { PeekApi } from "./types.ts";

type PeekWindow = Window & { gTromePeek?: PeekApi };

/**
 * Peek ("Ghé xem"). Init publishes `window.gTromePeek` (used by the
 * NRPeekLink actor for Alt+Click) and notes Alt+left mousedowns so the actor
 * can require a real gesture; the sheet itself is built on first use.
 */
@noraComponent(import.meta.hot)
export default class Peek extends NoraComponentBase {
  init(): void {
    const win = window as PeekWindow;
    win.gTromePeek = peekApiFor(win);
    // One capture listener; it only stores a timestamp on Alt+left clicks.
    const stopWatching = watchAltClicks(win);
    onCleanup(() => {
      stopWatching();
      closePeek(win);
      delete win.gTromePeek;
    });
  }
}
