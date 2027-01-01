/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Window routes for the OS Server: the Claude window and the window list.
 *
 *   POST /windows/claude  { show?: boolean }
 *     -> { windowId, created, state }
 *     Opens the Claude window minimized without taking the foreground, or
 *     returns the open one. `show: true` restores it without activating it.
 *   GET /windows
 *     -> [{ windowId, isClaude, state, tabCount, focused }]
 */

import type {
  Context as RouterContext,
  NamespaceBuilder,
} from "../router.sys.mts";
import { safeRoute } from "../shared/routes.sys.mts";
import type { ClaudeWindowAPI } from "./types.ts";

const ClaudeWindowModule = () =>
  ChromeUtils.importESModule(
    "resource://noraneko/modules/os-apis/web/ClaudeWindow.sys.mjs",
  ) as { ClaudeWindow: ClaudeWindowAPI };

export function registerWindowRoutes(api: NamespaceBuilder): void {
  api.namespace("/windows", (w: NamespaceBuilder) => {
    w.get<unknown, unknown>(
      "",
      safeRoute(() => {
        const { ClaudeWindow } = ClaudeWindowModule();
        return { status: 200, body: ClaudeWindow.list() };
      }),
    );

    w.post<unknown, unknown>(
      "/claude",
      safeRoute(async (ctx: RouterContext) => {
        const json = ctx.json() as { show?: unknown } | null;
        if (json?.show !== undefined && typeof json.show !== "boolean") {
          return { status: 400, body: { error: "show must be a boolean" } };
        }
        const { ClaudeWindow } = ClaudeWindowModule();
        const result = await ClaudeWindow.ensure({ show: json?.show === true });
        return { status: 200, body: result };
      }),
    );
  });
}
