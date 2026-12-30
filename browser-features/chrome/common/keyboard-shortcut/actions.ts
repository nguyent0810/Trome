/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { gestureActions } from "../mouse-gesture/utils/gestures.ts";
import { openInlineTabUrlEditorForSelectedTab } from "../tab-inline-edit/controller.ts";
import {
  FOCUS_MODE_ACTION,
  INBOX_ACTION,
  LATEST_UNREAD_ACTION,
  WEB_PANEL_SHORTCUT_COUNT,
  webPanelActionId,
} from "./defaults.ts";
import type {
  KeyboardActionFn,
  KeyboardOnlyActionRegistration,
} from "./type.ts";

export const INLINE_TAB_URL_ACTION_ID = "floorp-edit-tab-url" as const;

/** What the panel sidebar publishes on each browser window. */
type PanelRailWindow = Window & {
  floorpPanelSidebarToggleNth?: (n: number) => boolean;
  floorpPanelSidebarToggleFocusMode?: () => void;
  floorpPanelSidebarFocusKey?: () => void;
  floorpPanelSidebarToggleInbox?: () => boolean;
  floorpPanelSidebarJumpToLatestUnread?: () => boolean;
};

const webPanelActions: KeyboardOnlyActionRegistration[] = Array.from(
  { length: WEB_PANEL_SHORTCUT_COUNT },
  (_, index) =>
    Object.freeze({
      name: webPanelActionId(index + 1),
      fn: (win: Window): boolean =>
        (win as PanelRailWindow).floorpPanelSidebarToggleNth?.(index + 1) ??
          false,
    }),
);

export const KEYBOARD_ONLY_ACTIONS: readonly KeyboardOnlyActionRegistration[] =
  Object.freeze([
    Object.freeze({
      name: INLINE_TAB_URL_ACTION_ID,
      fn: (win: Window): void => {
        openInlineTabUrlEditorForSelectedTab(win);
      },
    }),
    ...webPanelActions,
    Object.freeze({
      name: FOCUS_MODE_ACTION,
      // Alt+M: ends focus mode, or offers 25/45/90 minutes (older rails: toggle).
      fn: (win: Window): boolean => {
        const rail = win as PanelRailWindow;
        const press = rail.floorpPanelSidebarFocusKey ??
          rail.floorpPanelSidebarToggleFocusMode;
        press?.();
        return press !== undefined;
      },
    }),
    Object.freeze({
      name: INBOX_ACTION,
      fn: (win: Window): boolean =>
        (win as PanelRailWindow).floorpPanelSidebarToggleInbox?.() ?? false,
    }),
    Object.freeze({
      name: LATEST_UNREAD_ACTION,
      fn: (win: Window): boolean =>
        (win as PanelRailWindow).floorpPanelSidebarJumpToLatestUnread?.() ??
          false,
    }),
  ]);

const keyboardOnlyActionMap = new Map(
  KEYBOARD_ONLY_ACTIONS.map((action) => [action.name, action.fn]),
);

export function getKeyboardOnlyActions(): readonly KeyboardOnlyActionRegistration[] {
  return KEYBOARD_ONLY_ACTIONS;
}

export function getKeyboardShortcutAction(
  actionId: string,
): KeyboardActionFn | undefined {
  return keyboardOnlyActionMap.get(actionId) ??
    gestureActions.getAction(actionId);
}
