/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Type definitions for TabManager API
 *
 * TabManager-specific types that extend the common BrowserAutomationService.
 */

import type { BrowserAutomationService, ScreenshotRect } from "../shared/types.ts";

// Re-export common types
export type { ScreenshotRect };

export interface TabInfo {
  browserId: string;
  windowId: string;
  title: string;
  url: string;
  selected: boolean;
  pinned: boolean;
  /** The tab is in the Claude window. */
  claudeWindow?: boolean;
}

/** One file as the page sees it after an upload or drop. */
export interface UploadedFile {
  name: string;
  size: number;
  type: string;
}

export interface FileInputResult {
  ok: boolean;
  stage: string;
  files: UploadedFile[];
  accepted?: boolean;
  error?: string;
}

export interface TrustedInputResult {
  ok: boolean;
  stage: string;
  keys?: number;
  notPrevented?: number;
  value?: string | null;
  activeIsTarget?: boolean;
  transaction?: "native" | "tests";
  error?: string;
}

export type TypeMode = "trusted" | "ime" | "dom";

export interface CreateInstanceOptions {
  inBackground?: boolean;
  waitForLoad?: boolean;
  /** "claude", "user", or a windowId from GET /windows. */
  windowId?: string;
  keepAlive?: boolean;
  overlay?: boolean;
}

export interface AttachOptions {
  overlay?: boolean;
  keepAlive?: boolean;
}

/**
 * TabManager API extends the common automation interface with
 * visible tab management capabilities.
 */
export interface TabManagerAPI extends BrowserAutomationService {
  // Instance management (tab-specific)
  createInstance(
    url: string,
    options?: CreateInstanceOptions,
  ): Promise<string>;
  attachToTab(
    browserId: string,
    options?: AttachOptions,
  ): Promise<string | null>;
  focusInstance(instanceId: string): void;
  hasInstance(instanceId: string): boolean;
  setKeepAlive(instanceId: string, enabled: boolean): boolean;
  isKeepAlive(instanceId: string): boolean;
  uploadFiles(
    instanceId: string,
    selector: string | undefined,
    paths: string[],
  ): Promise<FileInputResult>;
  dropFiles(
    instanceId: string,
    selector: string | undefined,
    paths: string[],
  ): Promise<FileInputResult>;
  typeText(
    instanceId: string,
    selector: string | undefined,
    text: string,
    options?: { mode?: TypeMode; delayMs?: number; clear?: boolean },
  ): Promise<TrustedInputResult & { mode: TypeMode }>;
  pressKeys(
    instanceId: string,
    keys: string,
    options?: { selector?: string; delayMs?: number },
  ): Promise<TrustedInputResult>;
  listTabs(): Promise<TabInfo[]>;
  getInstanceInfo(instanceId: string): Promise<unknown | null>;
  destroyInstance(instanceId: string): Promise<void>;
  closeTab(instanceId: string): Promise<void>;

  // TabManager also has getElement
  getElement(instanceId: string, selector: string): Promise<string | null>;

  // Override getURI to return non-null (tabs always have a URI)
  getURI(instanceId: string): Promise<string>;
}
