/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { z } from "zod";
import type { OsClient } from "../client/os_client.ts";
import type { ToolResult } from "../format/content.ts";
import type { YouTubeService } from "../youtube/service.ts";

/** Sends an MCP progress notification when the caller asked for one. */
export type ProgressFn = (
  progress: number,
  total?: number,
  message?: string,
) => Promise<void>;

export interface ToolDeps {
  client: OsClient;
  youtube: YouTubeService;
}

export interface ToolContext extends ToolDeps {
  progress: ProgressFn;
}

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  schema: z.ZodRawShape;
  annotations?: ToolAnnotations;
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>;
}

/** Typed helper: `run` sees the parsed arguments of `schema`. */
export function defineTool<S extends z.ZodRawShape>(def: {
  name: string;
  title: string;
  description: string;
  schema: S;
  annotations?: ToolAnnotations;
  run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<ToolResult>;
}): ToolDef {
  return def as unknown as ToolDef;
}

// -- Shared parameter schemas ------------------------------------------------

export const instanceId = z
  .string()
  .min(1)
  .describe("Instance id from trome_tabs open/attach (or trome_apps attach).");

export const selector = z
  .string()
  .optional()
  .describe("CSS selector of the target element.");

export const fingerprint = z
  .string()
  .optional()
  .describe(
    "Element fingerprint (8 or 16 chars) shown in trome_read text output; preferred over selector when available.",
  );

export const focus = z
  .boolean()
  .optional()
  .describe(
    "Bring the tab's window to the foreground first. Default false: work happens in the background without stealing the user's focus. Only set when a page refuses to react unless focused.",
  );

export const maxChars = z
  .number()
  .int()
  .min(0)
  .optional()
  .describe(
    "Cut output after this many characters (default 20000, 0 = no limit).",
  );

/** Drop undefined keys so request bodies stay minimal. */
export function compact<T extends Record<string, unknown>>(o: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as Partial<T>;
}

export function requireTarget(
  args: { selector?: string; fingerprint?: string },
  what = "target element",
): void {
  if (!args.selector && !args.fingerprint) {
    throw new Error(`Give selector or fingerprint for the ${what}.`);
  }
}
