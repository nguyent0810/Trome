/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

export type WindowState = "minimized" | "normal" | "maximized" | "fullscreen";

export interface WindowInfo {
  windowId: string;
  isClaude: boolean;
  state: WindowState;
  tabCount: number;
  focused: boolean;
}

export interface ClaudeWindowResult {
  windowId: string;
  created: boolean;
  state: WindowState;
}

export interface ClaudeWindowAPI {
  ensure(options?: { show?: boolean }): Promise<ClaudeWindowResult>;
  list(): WindowInfo[];
}
