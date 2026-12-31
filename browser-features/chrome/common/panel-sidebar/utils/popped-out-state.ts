/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Which apps run in a floating window, as a signal for this window's rail:
 * an app running there is not asleep, though the sidebar has no copy of it.
 * Follows the notifications every pop-out already sends; no polling.
 */

import { createSignal, onCleanup } from "solid-js";
import { createRootHMR } from "@nora/solid-xul";
import {
  nextPoppedOut,
  POPPED_IN_TOPIC,
  POPPED_OUT_TOPIC,
  POPPED_PANEL_ATTR,
} from "./popped-out.ts";
import type { PoppedOutEvent } from "./type.ts";

/** The apps already floating when this window opens. */
function floatingNow(): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    const window = win as unknown as Window;
    const id = window.closed
      ? null
      : window.document?.documentElement?.getAttribute(POPPED_PANEL_ATTR);
    if (id) ids.add(id);
  }
  return ids;
}

function eventFor(
  subject: unknown,
  topic: string,
  data: string,
): PoppedOutEvent | null {
  if (topic === POPPED_OUT_TOPIC) return { kind: "out", panelId: data };
  if (topic === POPPED_IN_TOPIC) return { kind: "in", panelId: data };
  if (topic === "domwindowclosed") {
    const root = (subject as Window | null)?.document?.documentElement;
    return {
      kind: "closed",
      panelId: root?.getAttribute(POPPED_PANEL_ATTR) || null,
    };
  }
  return null;
}

function createPoppedOutState() {
  const [ids, setIds] = createSignal<ReadonlySet<string>>(floatingNow());
  const topics = [POPPED_OUT_TOPIC, POPPED_IN_TOPIC, "domwindowclosed"];
  const observer = {
    observe(subject: unknown, topic: string, data: string) {
      const event = eventFor(subject, topic, data);
      if (event) setIds((current) => nextPoppedOut(current, event));
    },
  };
  for (const topic of topics) Services.obs.addObserver(observer, topic);
  onCleanup(() => {
    for (const topic of topics) Services.obs.removeObserver(observer, topic);
  });
  return { ids };
}

const state = createRootHMR(createPoppedOutState, import.meta.hot);

/** True while `panelId` runs in a floating window (reactive). */
export function isPanelPoppedOut(panelId: string): boolean {
  return state.ids().has(panelId);
}
