// SPDX-License-Identifier: MPL-2.0

import { isPeekableUrl, peekKeyAction } from "./policy.ts";
import type {
  PeekApi,
  PeekHost,
  PeekKeyEventLike,
  PeekOpenOptions,
  PeekView,
} from "./types.ts";

export interface PeekController extends Omit<PeekApi, "hasRecentAltClick"> {
  /** Handle a key press; true when Peek used it (caller stops the event). */
  handleKey(event: PeekKeyEventLike): boolean;
}

/**
 * One window's Peek: at most one sheet. Opening again replaces the page;
 * closing (or moving the page to a tab/split) destroys the view, so nothing
 * of Peek stays alive while it is closed.
 */
export function createPeekController(host: PeekHost): PeekController {
  let view: PeekView | null = null;

  const closePeek = (): void => {
    const current = view;
    view = null;
    current?.destroy();
  };

  const moveOut = (move: (v: PeekView) => boolean): void => {
    const current = view;
    if (!current) return;
    view = null;
    try {
      move(current);
    } finally {
      current.destroy();
    }
  };

  const openPeek = (url: string, opts: PeekOpenOptions = {}): boolean => {
    if (!host.isEnabled() || !isPeekableUrl(url)) return false;
    if (!view) {
      view = host.createView({
        close: closePeek,
        openAsTab: () => moveOut((v) => v.openAsTab()),
        split: () => moveOut((v) => v.splitWithCurrent()),
      });
    }
    view.load(url, opts);
    return true;
  };

  const handleKey = (event: PeekKeyEventLike): boolean => {
    if (!view) return false;
    const action = peekKeyAction(event);
    if (action === "close") {
      closePeek();
      return true;
    }
    if (action === "open-tab") {
      moveOut((v) => v.openAsTab());
      return true;
    }
    return false;
  };

  return {
    openPeek,
    closePeek,
    isPeekOpen: () => view !== null,
    handleKey,
  };
}
