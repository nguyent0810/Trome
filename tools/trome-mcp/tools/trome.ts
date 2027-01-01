/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// Trome-only tools: sidebar social apps and privileged chrome eval
// (routes under /trome, see TROME-PLAN-9 route contract).

import { z } from "zod";
import { json } from "../format/content.ts";
import { compact, defineTool, maxChars, type ToolDef } from "./shared.ts";

const APP_ROUTES = {
  open: "open",
  attach: "attach",
  mute: "mute",
  sleep: "sleep",
  popout: "popout",
  add_account: "add-account",
} as const;

const apps = defineTool({
  name: "trome_apps",
  title: "Sidebar social apps",
  description: `Trome's sidebar apps (Zalo, Messenger, Facebook, Gmail, ...).
- list: apps with unreadCount/unreadDot, loaded, muted, sleeping.
- attach {id}: get an instanceId for the app's page so every page tool (trome_read, trome_click, trome_type, trome_screenshot) works inside it. Read chat content only when the user asks for it.
- open {id} (shows it to the user), mute {id, until: hour|morning|forever|off}, sleep {id}, popout {id}, add_account {id}.
- inbox: open the unified inbox. jump_unread: open the app with the newest unread.
- focus {minutes} / focus {stop:true}: Trome focus mode. sleep_all {includeChats?}.`,
  schema: {
    action: z.enum([
      "list",
      "open",
      "attach",
      "mute",
      "sleep",
      "popout",
      "add_account",
      "inbox",
      "jump_unread",
      "focus",
      "sleep_all",
    ]),
    id: z.string().optional().describe("App id from list."),
    until: z.enum(["hour", "morning", "forever", "off"]).optional(),
    minutes: z.number().int().min(1).optional(),
    stop: z.boolean().optional(),
    includeChats: z.boolean().optional(),
    maxChars,
  },
  run: async (a, { client }) => {
    switch (a.action) {
      case "list":
        return json(await client.request("GET", "/trome/apps"), a.maxChars);
      case "inbox":
        return json(await client.request("POST", "/trome/inbox"));
      case "jump_unread":
        return json(await client.request("POST", "/trome/jump-unread"));
      case "focus":
        return json(
          await client.request("POST", "/trome/focus", {
            body: compact({ minutes: a.minutes, stop: a.stop }),
          }),
        );
      case "sleep_all":
        return json(
          await client.request("POST", "/trome/sleep-all", {
            body: compact({ includeChats: a.includeChats }),
          }),
        );
      default: {
        if (!a.id) {
          throw new Error(`action "${a.action}" needs id (see action "list").`);
        }
        if (a.action === "mute" && !a.until) {
          throw new Error('action "mute" needs until.');
        }
        const path = `/trome/apps/${encodeURIComponent(a.id)}/${
          APP_ROUTES[a.action]
        }`;
        const body = a.action === "mute" ? { until: a.until } : undefined;
        return json(await client.request("POST", path, { body }));
      }
    }
  },
});

const chromeEval = defineTool({
  name: "trome_chrome_eval",
  title: "Privileged browser JS",
  description:
    "Run JavaScript with full browser (chrome) privileges in Trome's main window: Services, gBrowser, prefs, UI. Only works when the user has turned on the chrome-eval switch in about:hub#/trome (403 otherwise — ask them). The last expression is the result. Prefer page tools when they suffice.",
  schema: { code: z.string().min(1), maxChars },
  run: async ({ code, maxChars }, { client }) =>
    json(
      await client.request("POST", "/trome/chrome-eval", { body: { code } }),
      maxChars,
    ),
});

export const tromeTools: ToolDef[] = [apps, chromeEval];
