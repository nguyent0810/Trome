/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Sleeping apps a push arrived for since they last loaded: their button
 * shows a dot. Only the topic and the worker's scope and container are
 * read, never the message.
 *
 * A push may also be silent (no notification shown). Gecko gives chrome no
 * reliable signal for "this push showed a notification", so every push to a
 * sleeping app dots it; the dot only says "something arrived, open me".
 * Each window keeps its own dots; an app counts as asleep only when no
 * window runs it (in its sidebar or popped out).
 */

import { createSignal } from "solid-js";
import { createRootHMR } from "@nora/solid-xul";
import type { Panels } from "./type.ts";
import { panelsWokenByPush } from "./push-wake.ts";
import { poppedOutWindow } from "./popped-out.ts";

/** Fired by Gecko's push service for each message; data is the SW scope. */
export const PUSH_MESSAGE_TOPIC = "push-message";

const [pushDots, setPushDots] = createRootHMR(
  () => createSignal<ReadonlySet<string>>(new Set()),
  import.meta.hot,
);

export function hasPushDot(panelId: string): boolean {
  return pushDots().has(panelId);
}

export function clearPushDot(panelId: string): void {
  if (!pushDots().has(panelId)) return;
  const next = new Set(pushDots());
  next.delete(panelId);
  setPushDots(next);
}

function addPushDots(panelIds: readonly string[]): void {
  const added = panelIds.filter((id) => !pushDots().has(id));
  if (added.length) setPushDots(new Set([...pushDots(), ...added]));
}

type PushSubject = {
  QueryInterface?(iid: unknown): {
    principal?: { originAttributes?: { userContextId?: number } };
  };
};

/** The container of a push message's worker; 0 when unknown. */
function pushUserContextId(subject: unknown): number {
  try {
    const message = (subject as PushSubject | null)?.QueryInterface?.(
      Ci.nsIPushMessage,
    );
    return message?.principal?.originAttributes?.userContextId ?? 0;
  } catch {
    return 0;
  }
}

/** Whether any browser window runs this panel's page. */
export function isPanelLiveAnywhere(panelId: string): boolean {
  if (poppedOutWindow(panelId)) return true;
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    const doc = (win as unknown as Window).document;
    if (doc?.getElementById(`sidebar-panel-${panelId}`)) return true;
  }
  return false;
}

/**
 * Dot the sleeping panels each push belongs to. Returns the disposer.
 * `panels` is read when a push arrives.
 */
export function watchPushDots(
  panels: () => Panels,
  isLoaded: (panelId: string) => boolean = isPanelLiveAnywhere,
): () => void {
  const observer = {
    observe(subject: unknown, _topic: string, scope: string | null) {
      if (!scope) return;
      try {
        addPushDots(
          panelsWokenByPush(
            panels(),
            scope,
            pushUserContextId(subject),
            isLoaded,
          ),
        );
      } catch (error) {
        console.error("[PanelSidebar] push dot", error);
      }
    },
  };
  Services.obs.addObserver(observer, PUSH_MESSAGE_TOPIC);
  return () => Services.obs.removeObserver(observer, PUSH_MESSAGE_TOPIC);
}
