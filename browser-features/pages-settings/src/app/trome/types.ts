/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

export type TromeGroupId =
  | "appearance"
  | "apps"
  | "notifications"
  | "memory"
  | "shortcuts"
  | "typing";

/** Switches on the Trome page; each drives an existing setting. */
export type TromeSwitchId =
  | "verticalTabs"
  | "compactMode"
  | "appRail"
  | "appSleepOnClose"
  | "pushSleep"
  | "peek"
  | "smartSleep"
  | "memoryIndicator"
  | "idleReclaim"
  | "keyboardShortcuts"
  | "urlAutofill";

export interface TromeSwitchItem {
  kind: "switch";
  id: TromeSwitchId;
  /** Shown only when its pref exists (a feature that may not be shipped). */
  optional?: boolean;
}

export interface TromeLinkItem {
  kind: "link";
  id: string;
  /** A settings route ("/features/...") or a browser page ("about:..."). */
  to: string;
}

export type TromeItem = TromeSwitchItem | TromeLinkItem;

export interface TromeGroup {
  id: TromeGroupId;
  items: readonly TromeItem[];
}

/** Reads and writes one switch through the existing settings code. */
export interface TromeSwitchAdapter {
  /** The current value, or `null` when the setting does not exist. */
  read(): Promise<boolean | null>;
  write(value: boolean): Promise<void>;
}

/** "Claude điều khiển Trome": what the section reads from prefs. */
export interface ClaudeSettings {
  /** `floorp.os.enabled`: the local OS API server. */
  osEnabled: boolean;
  chromeEval: boolean;
  overlay: boolean;
  /** Resolved paths (pref, else the default). */
  denoPath: string;
  serverEntry: string;
  port: number;
}

/**
 * The local server as the section shows it: "running" answered `/health`;
 * "starting" is on but not answering yet; "unknown" where the page cannot
 * ask (not privileged).
 */
export interface ClaudeServerStatus {
  kind: "off" | "starting" | "running" | "unknown";
  port: number;
  /** The build can open a Claude window (`POST /windows/claude`). */
  claudeWindow: boolean;
}
