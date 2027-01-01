/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// Browser-level tools: status, windows, tabs/instances, workspaces,
// downloads, history and the raw escape hatch. Tab management is ported from
// floorp-mcp-server's floorp_manage_instance / floorp_list_tabs /
// floorp_manage_workspaces (MPL-2.0) and extended with Trome's Claude window.

import { z } from "zod";
import { hiddenId, isHiddenId, TromeError } from "../client/os_client.ts";
import { json, text } from "../format/content.ts";
import {
  compact,
  defineTool,
  focus,
  instanceId,
  maxChars,
  type ToolDef,
} from "./shared.ts";

const status = defineTool({
  name: "trome_status",
  title: "Trome status",
  description:
    "Check that Trome is running and reachable: version, OS API port, whether chrome-eval is enabled, and the Claude window. Call first when other trome_* tools fail.",
  schema: {},
  annotations: { readOnlyHint: true },
  run: async (_args, { client }) => {
    const health = await client.request("GET", "/health");
    let trome: unknown = null;
    try {
      trome = await client.request("GET", "/trome/status");
    } catch (e) {
      if (!(e instanceof TromeError) || e.kind !== "route_missing") throw e;
      trome = "this build has no /trome routes (older Trome)";
    }
    return json({ health, trome, port: client.port });
  },
});

const windows = defineTool({
  name: "trome_windows",
  title: "Trome windows",
  description:
    'Manage windows. Claude works in its own "Claude" window of the user\'s real Trome profile (logged-in sites, no headless). It opens minimized and is not activated, so the user keeps working undisturbed. action "list": all windows; "open_claude": create/return the Claude window (minimized); "show": restore the Claude window so the user can watch or help (e.g. a login or captcha).',
  schema: {
    action: z.enum(["list", "open_claude", "show"]),
  },
  run: async ({ action }, { client }) => {
    if (action === "list") return json(await client.request("GET", "/windows"));
    const body = action === "show" ? { show: true } : {};
    return json(await client.request("POST", "/windows/claude", { body }));
  },
});

const HISTORY_NAV: Record<string, string> = {
  reload: "location.reload()",
  back: "history.back()",
  forward: "history.forward()",
};

const tabs = defineTool({
  name: "trome_tabs",
  title: "Trome tabs",
  description:
    `Open, attach, navigate and close tabs. Every other page tool needs the instanceId returned here.
- list: all tabs (browserId, instanceId if controlled, windowId, url, title).
- open {url}: new tab, by default in Claude's minimized window (windowId "claude"; "user" = the user's window, or a windowId from trome_windows). Keeps the page awake while minimized. Returns instanceId.
- open_hidden {url?}: invisible scraper frame (no tab, no login-heavy sites); good for quick reads.
- attach {browserId}: control a tab the user already has open (from list).
- navigate {url} | reload | back | forward: in the instance.
- info: url/title of the instance. close: close the tab. release: stop controlling but leave the tab open.
- keep_alive {enabled}: keep a background tab running at full speed (default on in the Claude window).`,
  schema: {
    action: z.enum([
      "list",
      "open",
      "open_hidden",
      "attach",
      "navigate",
      "reload",
      "back",
      "forward",
      "info",
      "close",
      "release",
      "keep_alive",
    ]),
    instanceId: instanceId.optional(),
    url: z.string().optional().describe("http(s) URL or about:blank."),
    browserId: z.string().optional().describe(
      "For attach: browserId from list.",
    ),
    windowId: z
      .string()
      .optional()
      .describe('For open: "claude" (default), "user", or a windowId.'),
    waitForLoad: z.boolean().optional().describe(
      "For open: wait for load (default true).",
    ),
    keepAlive: z.boolean().optional(),
    overlay: z
      .boolean()
      .optional()
      .describe(
        "For open/attach: show the 'being automated' overlay (default off).",
      ),
    enabled: z.boolean().optional().describe("For keep_alive."),
    focus,
  },
  run: async (a, { client }) => {
    const need = (v: string | undefined, name: string): string => {
      if (!v) throw new Error(`action "${a.action}" needs ${name}.`);
      return v;
    };
    switch (a.action) {
      case "list":
        return json(await client.request("GET", "/tabs/list"));
      case "open": {
        const res = await client.request<{ instanceId: string }>(
          "POST",
          "/tabs/instances",
          {
            body: compact({
              url: need(a.url, "url"),
              inBackground: true,
              waitForLoad: a.waitForLoad ?? true,
              windowId: a.windowId ?? "claude",
              keepAlive: a.keepAlive,
              overlay: a.overlay,
              focus: a.focus,
            }),
          },
        );
        return json(res);
      }
      case "open_hidden": {
        const res = await client.request<{ instanceId: string }>(
          "POST",
          "/scraper/instances",
        );
        const id = hiddenId(res.instanceId);
        if (a.url) {
          try {
            await client.request("POST", client.instancePath(id, "/navigate"), {
              body: { url: a.url },
            });
          } catch (e) {
            // Do not leak the hidden frame when the first navigation fails.
            await client.request("DELETE", client.instancePath(id)).catch(
              () => {},
            );
            throw e;
          }
        }
        return json({ instanceId: id, hidden: true });
      }
      case "attach":
        return json(
          await client.request("POST", "/tabs/attach", {
            body: compact({
              browserId: need(a.browserId, "browserId"),
              overlay: a.overlay,
              keepAlive: a.keepAlive,
            }),
          }),
        );
      case "navigate": {
        const id = need(a.instanceId, "instanceId");
        await client.request("POST", client.instancePath(id, "/navigate"), {
          body: compact({ url: need(a.url, "url"), focus: a.focus }),
        });
        return text(
          `Navigating ${id} to ${a.url}. Use trome_wait_for {event:"load"} or trome_read next.`,
        );
      }
      case "reload":
      case "back":
      case "forward": {
        const id = need(a.instanceId, "instanceId");
        // No dedicated route: run it in the page after the reply is sent.
        await client.request("POST", client.instancePath(id, "/evaluate"), {
          body: {
            script: `setTimeout(() => ${
              HISTORY_NAV[a.action]
            }, 0); return true;`,
          },
        });
        return text(`${a.action} requested for ${id}.`);
      }
      case "info": {
        const id = need(a.instanceId, "instanceId");
        // Not GET /tabs/instances/:id: that also returns full HTML and a
        // screenshot (TabManagerServices.getInstanceInfo).
        const [uri, title] = await Promise.all([
          client.request<{ uri?: string | null }>(
            "GET",
            client.instancePath(id, "/uri"),
          ),
          client.request<{ title?: string | null }>(
            "GET",
            client.instancePath(id, "/title"),
          ),
        ]);
        return json({
          instanceId: id,
          url: uri?.uri ?? null,
          title: title?.title ?? null,
          hidden: isHiddenId(id),
        });
      }
      case "close": {
        const id = need(a.instanceId, "instanceId");
        if (isHiddenId(id)) {
          await client.request("DELETE", client.instancePath(id));
        } else {
          await client.request("POST", client.instancePath(id, "/close"));
        }
        return text(`Closed ${id}.`);
      }
      case "release": {
        const id = need(a.instanceId, "instanceId");
        await client.request("DELETE", client.instancePath(id));
        return text(`Released ${id}; the tab stays open.`);
      }
      case "keep_alive": {
        const id = need(a.instanceId, "instanceId");
        return json(
          await client.request("POST", client.instancePath(id, "/keep-alive"), {
            body: { enabled: a.enabled ?? true },
          }),
        );
      }
    }
  },
});

const workspaces = defineTool({
  name: "trome_workspaces",
  title: "Trome workspaces",
  description:
    'Workspaces (tab groups) of the user\'s window. action "list" | "current" | "next" | "previous" | "switch" {workspaceId}. Switching changes what the user sees; only do it when asked.',
  schema: {
    action: z.enum(["list", "current", "next", "previous", "switch"]),
    workspaceId: z.string().optional(),
  },
  run: async ({ action, workspaceId }, { client }) => {
    switch (action) {
      case "list":
        return json(await client.request("GET", "/workspaces/"));
      case "current":
        return json(await client.request("GET", "/workspaces/current"));
      case "next":
      case "previous":
        return json(await client.request("POST", `/workspaces/${action}`));
      case "switch":
        if (!workspaceId) throw new Error('action "switch" needs workspaceId.');
        return json(
          await client.request(
            "POST",
            `/workspaces/${encodeURIComponent(workspaceId)}/switch`,
          ),
        );
    }
  },
});

const downloads = defineTool({
  name: "trome_downloads",
  title: "Trome downloads",
  description:
    'Recent downloads (file path, url, state, bytes). To wait for one to finish use trome_wait_for {event:"download-complete"}.',
  schema: { limit: z.number().int().min(1).max(1000).optional(), maxChars },
  annotations: { readOnlyHint: true },
  run: async ({ limit, maxChars }, { client }) =>
    json(
      await client.request("GET", "/browser/downloads", {
        query: { limit: limit ?? 20 },
      }),
      maxChars,
    ),
});

const history = defineTool({
  name: "trome_history",
  title: "Trome history",
  description:
    "Recent browsing history of the user's profile (url, title, time).",
  schema: { limit: z.number().int().min(1).max(1000).optional(), maxChars },
  annotations: { readOnlyHint: true },
  run: async ({ limit, maxChars }, { client }) =>
    json(
      await client.request("GET", "/browser/history", {
        query: { limit: limit ?? 20 },
      }),
      maxChars,
    ),
});

const raw = defineTool({
  name: "trome_raw_request",
  title: "Raw OS API request",
  description:
    "Escape hatch: call any Trome OS API route that has no dedicated tool, e.g. GET /tabs/instances/<id>/attribute?name=href&selector=a. Path starts with /. Auth is added for you.",
  schema: {
    method: z.enum(["GET", "POST", "DELETE"]),
    path: z.string().startsWith("/"),
    query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
      .optional(),
    body: z.unknown().optional(),
    timeoutMs: z.number().int().min(1).max(600_000).optional(),
    maxChars,
  },
  run: async ({ method, path, query, body, timeoutMs, maxChars }, { client }) =>
    json(
      await client.request(method, path, { query, body, timeoutMs }),
      maxChars,
    ),
});

export const sessionTools: ToolDef[] = [
  status,
  windows,
  tabs,
  workspaces,
  downloads,
  history,
  raw,
];
