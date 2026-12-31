/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Sleep snapshots ("ảnh lúc ngủ"): as a web panel that may go to sleep
 * leaves view, a picture of it is kept; if it sleeps, the picture is shown
 * dimmed while it loads again, so a woken app looks open at once. (Taken on
 * leaving view, not at unload: a hidden panel has no height to draw.) No memory is saved by this; it only feels
 * faster.
 *
 * The pictures hold private messages: they live in this window's memory
 * only, as encoded blobs (never on disk, never in session store), and go
 * with the window. Pure decisions and the store are here; the Gecko side is
 * in panel-snapshot-gecko.ts.
 */

import { idleUnloadMs, mayUnloadInBackground } from "./panel-lifecycle.ts";
import type { Panel, PanelSidebarConfig } from "./type.ts";

/** Off: no picture is taken or shown. */
export const SLEEP_SNAPSHOT_PREF = "trome.panel.sleepSnapshot.enabled";

/** All of a window's pictures together stay under this. */
export const SLEEP_SNAPSHOT_BUDGET_BYTES = 1024 * 1024;

/** The picture is taken at most this many device pixels (~800 x 800). */
export const SLEEP_SNAPSHOT_MAX_PIXELS = 640_000;

/** WebP (JPEG where WebP fails) quality. */
export const SLEEP_SNAPSHOT_QUALITY = 0.7;

/** The overlay never stays longer than this. */
export const SLEEP_SNAPSHOT_MAX_SHOW_MS = 15_000;

/** A capture that takes longer is given up. */
export const SLEEP_SNAPSHOT_CAPTURE_TIMEOUT_MS = 1_000;

export type SleepSnapshotContext = {
  enabled: boolean;
  panelType: "web" | "static" | "extension";
  privateWindow: boolean;
  /** Focus mode hides this app. */
  hushedByFocus: boolean;
  /** A screen, window or tab is being shared. */
  screenSharing: boolean;
  /** The app runs in a floating window now. */
  poppedOut: boolean;
};

export type SleepSnapshotSkipReason =
  | "disabled"
  | "not-web"
  | "private"
  | "focus"
  | "screen-sharing"
  | "popped-out";

/** Why no picture is taken (or shown), or null to go ahead. */
export function sleepSnapshotSkipReason(
  context: SleepSnapshotContext,
): SleepSnapshotSkipReason | null {
  if (!context.enabled) return "disabled";
  if (context.panelType !== "web") return "not-web";
  if (context.privateWindow) return "private";
  if (context.hushedByFocus) return "focus";
  if (context.screenSharing) return "screen-sharing";
  if (context.poppedOut) return "popped-out";
  return null;
}

/**
 * Whether a panel leaving view may go to sleep later, so is worth a picture:
 * hidden panels unload after a delay and this one is not kept running.
 * Pure; the one rule for "may sleep" that snapshots follow. Sleep policies
 * that put more panels to sleep (push-woken apps) extend it here.
 */
export function panelMaySleep(
  panel: Panel | undefined,
  config: PanelSidebarConfig,
  selectedPanelId: string | null,
): boolean {
  return idleUnloadMs(config) > 0 &&
    mayUnloadInBackground(panel, selectedPanelId);
}

/**
 * What a picture shows: the panel's site and container. A picture taken
 * before either changed is not shown.
 */
export function sleepSnapshotTag(panel: Panel): string {
  let origin = "";
  try {
    origin = new URL(panel.url ?? "").origin;
  } catch {
    origin = panel.url ?? "";
  }
  return `${origin}|${panel.userContextId ?? 0}`;
}

/** Where the picture sits in its panel, in CSS pixels. */
export type SleepSnapshotRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** A kept picture, with what it shows and where. */
export type SleepSnapshot = {
  blob: Blob;
  tag: string;
  rect: SleepSnapshotRect;
};

/**
 * Drawing scale for a viewport of `width` x `height` CSS pixels: at most
 * 1 CSS pixel per pixel (the picture is dimmed and brief, sharpness is not
 * worth the bytes), less for viewports above SLEEP_SNAPSHOT_MAX_PIXELS.
 * 0 when there is nothing to draw.
 */
export function sleepSnapshotScale(
  width: number,
  height: number,
  devicePixelRatio: number,
): number {
  if (!(width > 0) || !(height > 0)) return 0;
  const scale = Math.min(1, devicePixelRatio > 0 ? devicePixelRatio : 1);
  const area = width * height * scale * scale;
  return area <= SLEEP_SNAPSHOT_MAX_PIXELS
    ? scale
    : scale * Math.sqrt(SLEEP_SNAPSHOT_MAX_PIXELS / area);
}

/**
 * Panel id -> picture, oldest first. Each picture is taken once: showing it
 * removes it. Past the byte budget the oldest pictures go.
 */
export class SleepSnapshotStore {
  private readonly pictures = new Map<string, SleepSnapshot>();
  private bytes = 0;

  constructor(private readonly budget = SLEEP_SNAPSHOT_BUDGET_BYTES) {}

  get size(): number {
    return this.pictures.size;
  }

  get totalBytes(): number {
    return this.bytes;
  }

  put(panelId: string, picture: SleepSnapshot): void {
    this.drop(panelId);
    if (picture.blob.size > this.budget) return;
    this.pictures.set(panelId, picture);
    this.bytes += picture.blob.size;
    for (const [id, old] of this.pictures) {
      if (this.bytes <= this.budget) break;
      this.pictures.delete(id);
      this.bytes -= old.blob.size;
    }
  }

  /** The picture, without taking it. */
  peek(panelId: string): SleepSnapshot | undefined {
    return this.pictures.get(panelId);
  }

  /** Take the picture, if it still shows what `tag` says. */
  take(panelId: string, tag?: string): SleepSnapshot | undefined {
    const picture = this.pictures.get(panelId);
    this.drop(panelId);
    return picture && (tag === undefined || picture.tag === tag)
      ? picture
      : undefined;
  }

  drop(panelId: string): void {
    const picture = this.pictures.get(panelId);
    if (!picture) return;
    this.pictures.delete(panelId);
    this.bytes -= picture.blob.size;
  }

  clear(): void {
    this.pictures.clear();
    this.bytes = 0;
  }
}
