/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { OsClient, type OsClientOptions } from "./client/os_client.ts";
import { error } from "./format/content.ts";
import { inputTools } from "./tools/input.ts";
import { pageTools } from "./tools/page.ts";
import { sessionTools } from "./tools/session.ts";
import type { ToolContext, ToolDef, ToolDeps } from "./tools/shared.ts";
import { tromeTools } from "./tools/trome.ts";
import { youtubeTools } from "./tools/youtube.ts";
import {
  type BrowserOpener,
  YouTubeService,
  type YouTubeServiceOptions,
} from "./youtube/service.ts";

export const VERSION = "0.1.0";

export const ALL_TOOLS: ToolDef[] = [
  ...sessionTools,
  ...pageTools,
  ...inputTools,
  ...tromeTools,
  ...youtubeTools,
];

const INSTRUCTIONS =
  `Trome is the user's own browser (Firefox-based), running with their real profile and logins, not headless.
Workflow: trome_tabs {action:"open", url} → instanceId (opens in Claude's own minimized window, so the user's screen and focus are untouched) → trome_read {what:"text"} (Markdown with element fingerprints) → trome_click / trome_type / trome_press / trome_upload with those fingerprints → trome_wait_for → trome_screenshot to check.
Typing uses real trusted key events. Upload files by absolute path (trome_upload), never by reading the file.
Sidebar chat apps: trome_apps. YouTube uploads: youtube_auth once, then youtube_upload (background job; poll youtube_upload_status). TikTok and other sites: drive the web page with the generic tools, reading the page as you go.
If a tool says Trome is unreachable, ask the user to open Trome and enable "Claude điều khiển Trome" in about:hub#/trome.`;

/** Opens Google's consent page in the user's window (they must interact). */
export function osBrowserOpener(client: OsClient): BrowserOpener {
  return {
    async open(url) {
      const res = await client.request<{ instanceId?: string }>(
        "POST",
        "/tabs/instances",
        {
          body: {
            url,
            windowId: "user",
            inBackground: false,
            waitForLoad: false,
            focus: true,
          },
        },
      );
      return res?.instanceId ?? null;
    },
    async close(id) {
      await client.request("POST", client.instancePath(id, "/close"));
    },
  };
}

export interface ServerOptions {
  client?: OsClientOptions;
  youtube?: YouTubeServiceOptions;
  tools?: ToolDef[];
}

export function createDeps(o: ServerOptions = {}): ToolDeps {
  const client = new OsClient(o.client);
  const youtube = new YouTubeService({
    browser: osBrowserOpener(client),
    ...o.youtube,
  });
  return { client, youtube };
}

export function createTromeServer(
  o: ServerOptions = {},
  deps = createDeps(o),
): McpServer {
  const server = new McpServer(
    { name: "trome", version: VERSION },
    { instructions: INSTRUCTIONS },
  );
  for (const tool of o.tools ?? ALL_TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.schema,
        annotations: tool.annotations,
      },
      // deno-lint-ignore no-explicit-any
      (async (args: Record<string, unknown>, extra: any) => {
        const token = extra?._meta?.progressToken;
        const ctx: ToolContext = {
          ...deps,
          progress: async (progress, total, message) => {
            if (token === undefined) return;
            await extra.sendNotification({
              method: "notifications/progress",
              params: { progressToken: token, progress, total, message },
            }).catch(() => {});
          },
        };
        try {
          return await tool.run(args, ctx);
        } catch (e) {
          return error(e instanceof Error ? e.message : String(e));
        }
        // deno-lint-ignore no-explicit-any
      }) as any,
    );
  }
  return server;
}
