/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Panels held awake in this window, for an automation client (Claude
 * through the local OS API) that works in them out of view. A held panel
 * does not sleep (idle unload, push apps' delay, low memory, "sleep all")
 * and its page stays active like a shown one. Reactive.
 */

import { createSignal } from "solid-js";
import { createRootHMR } from "@nora/solid-xul";

const [held, setHeld] = createRootHMR(
  () => createSignal<ReadonlySet<string>>(new Set()),
  import.meta.hot,
);

export const heldPanels = held;

export function isPanelHeld(panelId: string): boolean {
  return held().has(panelId);
}

/** Hold or release `panelId`; returns whether that changed anything. */
export function setPanelHeld(panelId: string, on: boolean): boolean {
  if (held().has(panelId) === on) return false;
  setHeld((current) => {
    const next = new Set(current);
    if (on) next.add(panelId);
    else next.delete(panelId);
    return next;
  });
  return true;
}
