/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Trome routes of the OS server: the sidebar apps (Zalo, Messenger, Gmail…)
 * and privileged evaluation. They drive the app bar the browser window
 * publishes (panel-sidebar/utils/panel-rail-api.ts); unread data is counts
 * and dots only.
 *
 * - GET  /trome/apps                      -> TromeApp[]
 * - POST /trome/apps/:id/open             -> { ok }
 * - POST /trome/apps/:id/attach           -> { instanceId }
 *        { overlay?, keepAlive? }  (loads a sleeping app out of view first)
 * - POST /trome/apps/:id/mute             { until: hour|morning|forever|off }
 * - POST /trome/apps/:id/sleep            -> { ok }
 * - POST /trome/apps/:id/popout           -> { ok }
 * - POST /trome/apps/:id/add-account      -> { ok }
 * - POST /trome/inbox                     -> { ok }
 * - POST /trome/jump-unread               -> { ok, id? }
 * - POST /trome/focus    { minutes?, stop? } -> { ok, focusMode }
 * - POST /trome/sleep-all { includeChats? }  -> { ok, count }
 * - GET  /trome/status                    -> TromeStatus
 * - POST /trome/chrome-eval { code }      -> { result }  (403 unless
 *        trome.mcp.chromeEval.enabled)
 */

import type {
  Context as RouterContext,
  HttpResult,
  NamespaceBuilder,
} from "../router.sys.mts";
import { safeRoute } from "../shared/routes.sys.mts";
import {
  CHROME_EVAL_PREF,
  DEFAULT_OS_PORT,
  OS_PORT_PREF,
  OVERLAY_PREF,
} from "./defines.ts";
import type {
  RailEntryDetails,
  RailWindow,
  TromeApp,
  TromeMuteUntil,
  TromeRouteDeps,
  TromeStatus,
} from "./types.ts";
import { toJsonSafe } from "./host.sys.mts";

type Body = Record<string, unknown>;
type Result = HttpResult<unknown>;

const MUTE_UNTIL: readonly TromeMuteUntil[] = [
  "hour",
  "morning",
  "forever",
  "off",
];

const MAX_FOCUS_MINUTES = 24 * 60;

export function toTromeApp(entry: RailEntryDetails): TromeApp {
  return {
    id: entry.id,
    title: entry.title,
    url: entry.url,
    container: entry.container,
    loaded: entry.loaded,
    keepAlive: entry.keepAlive,
    muted: entry.muted,
    mutedUntil: entry.mutedUntil,
    unreadCount: entry.unreadCount,
    unreadDot: entry.unreadDot,
    poppedOut: entry.poppedOut,
    sleeping: !entry.loaded,
    selected: entry.selected,
  };
}

const error = (status: number, message: string): Result => ({
  status,
  body: { error: message },
});

const NO_APP_BAR = () =>
  error(503, "The sidebar app bar is not available in any browser window");

const unknownApp = (id: string) => error(404, `App not found: ${id}`);

function bodyOf(ctx: RouterContext): Body {
  try {
    const json = ctx.json<unknown>();
    return json && typeof json === "object" ? json as Body : {};
  } catch {
    return {};
  }
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    // A short, bounded wait for one app to load (see attach).
    const { setTimeout } = ChromeUtils.importESModule(
      "resource://gre/modules/Timer.sys.mjs",
    );
    setTimeout(resolve, ms);
  });

async function waitForContentBrowser(
  rail: RailWindow,
  id: string,
  timeoutMs: number,
): Promise<XULBrowserElement | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const browser = rail.floorpPanelSidebarContentBrowser?.(id) ?? null;
    if (browser) return browser;
    if (Date.now() >= deadline) return null;
    await sleep(100);
  }
}

export function registerTromeRoutes(
  api: NamespaceBuilder,
  deps: TromeRouteDeps,
): void {
  /** The rail window and the app, or the error to answer with. */
  function withApp(
    id: string,
  ):
    | { ok: true; rail: RailWindow; app: RailEntryDetails }
    | { ok: false; result: Result } {
    const rail = deps.railWindow();
    const details = rail?.floorpPanelSidebarAppDetails?.();
    if (!rail || !details) return { ok: false, result: NO_APP_BAR() };
    const app = details.find((entry) => entry.id === id);
    if (!app) return { ok: false, result: unknownApp(id) };
    return { ok: true, rail, app };
  }

  api.namespace("/trome", (t: NamespaceBuilder) => {
    t.get(
      "/apps",
      safeRoute((): Result => {
        const details = deps.railWindow()?.floorpPanelSidebarAppDetails?.();
        if (!details) return NO_APP_BAR();
        return { status: 200, body: details.map(toTromeApp) };
      }),
    );

    t.post(
      "/apps/:id/open",
      safeRoute((ctx: RouterContext): Result => {
        const found = withApp(ctx.params.id);
        if (!found.ok) return found.result;
        const ok = found.rail.floorpPanelSidebarOpen?.(found.app.id) ?? false;
        return { status: 200, body: { ok } };
      }),
    );

    t.post(
      "/apps/:id/attach",
      safeRoute(async (ctx: RouterContext): Promise<Result> => {
        const found = withApp(ctx.params.id);
        if (!found.ok) return found.result;
        const { rail, app } = found;
        const attacher = deps.tabManager();
        if (typeof attacher.attachToBrowser !== "function") {
          return error(501, "attachToBrowser is not available in this build");
        }
        const body = bodyOf(ctx);
        let browser = rail.floorpPanelSidebarContentBrowser?.(app.id) ?? null;
        if (!browser) {
          if (app.poppedOut) {
            return error(
              409,
              "The app runs in its pop-out window; open it first",
            );
          }
          // Load a sleeping app out of view; without that, show it.
          const started = rail.floorpPanelSidebarLoad?.(app.id) ??
            rail.floorpPanelSidebarOpen?.(app.id) ?? false;
          if (!started) return error(409, `Could not load app: ${app.id}`);
          browser = await waitForContentBrowser(
            rail,
            app.id,
            deps.attachLoadTimeoutMs,
          );
          if (!browser) {
            return error(504, `App did not load in time: ${app.id}`);
          }
        }
        const instanceId = await attacher.attachToBrowser(browser, {
          overlay: typeof body.overlay === "boolean"
            ? body.overlay
            : deps.boolPref(OVERLAY_PREF, false),
          ...(typeof body.keepAlive === "boolean"
            ? { keepAlive: body.keepAlive }
            : {}),
        });
        return { status: 200, body: { instanceId } };
      }),
    );

    t.post(
      "/apps/:id/mute",
      safeRoute((ctx: RouterContext): Result => {
        const until = bodyOf(ctx).until;
        const known = MUTE_UNTIL.find((value) => value === until);
        if (!known) {
          return error(400, `until must be one of: ${MUTE_UNTIL.join(", ")}`);
        }
        const found = withApp(ctx.params.id);
        if (!found.ok) return found.result;
        const ok = known === "off"
          ? found.rail.floorpPanelSidebarUnmuteApp?.(found.app.id) ?? false
          : found.rail.floorpPanelSidebarMuteApp?.(found.app.id, known) ??
            false;
        return { status: 200, body: { ok } };
      }),
    );

    t.post(
      "/apps/:id/sleep",
      safeRoute((ctx: RouterContext): Result => {
        const found = withApp(ctx.params.id);
        if (!found.ok) return found.result;
        const sleepApp = found.rail.floorpPanelSidebarSleep;
        if (!sleepApp) return error(501, "Sleeping one app is not available");
        return { status: 200, body: { ok: sleepApp(found.app.id) } };
      }),
    );

    t.post(
      "/apps/:id/popout",
      safeRoute(async (ctx: RouterContext): Promise<Result> => {
        const found = withApp(ctx.params.id);
        if (!found.ok) return found.result;
        const popOut = found.rail.floorpPanelSidebarPopOut;
        if (!popOut) return error(501, "Pop-out is not available");
        return { status: 200, body: { ok: await popOut(found.app.id) } };
      }),
    );

    t.post(
      "/apps/:id/add-account",
      safeRoute((ctx: RouterContext): Result => {
        const found = withApp(ctx.params.id);
        if (!found.ok) return found.result;
        const ok = found.rail.floorpPanelSidebarAddAccount?.(found.app.id) ??
          false;
        return { status: 200, body: { ok } };
      }),
    );

    t.post(
      "/inbox",
      safeRoute((): Result => {
        const rail = deps.railWindow();
        if (!rail?.floorpPanelSidebarOpenInbox) return NO_APP_BAR();
        rail.floorpPanelSidebarOpenInbox();
        return { status: 200, body: { ok: true } };
      }),
    );

    t.post(
      "/jump-unread",
      safeRoute((): Result => {
        const rail = deps.railWindow();
        if (!rail?.floorpPanelSidebarJumpToLatestUnread) return NO_APP_BAR();
        const ok = rail.floorpPanelSidebarJumpToLatestUnread();
        const shown = ok
          ? rail.floorpPanelSidebarAppDetails?.().find((app) => app.selected)
            ?.id
          : undefined;
        return { status: 200, body: shown ? { ok, id: shown } : { ok } };
      }),
    );

    t.post(
      "/focus",
      safeRoute((ctx: RouterContext): Result => {
        const rail = deps.railWindow();
        if (!rail?.floorpPanelSidebarIsFocusMode) return NO_APP_BAR();
        const body = bodyOf(ctx);
        if (body.stop === true) {
          rail.floorpPanelSidebarStopFocus?.();
        } else if (body.minutes !== undefined) {
          const minutes = body.minutes;
          if (
            typeof minutes !== "number" || !Number.isFinite(minutes) ||
            minutes <= 0 || minutes > MAX_FOCUS_MINUTES
          ) {
            return error(
              400,
              `minutes must be between 1 and ${MAX_FOCUS_MINUTES}`,
            );
          }
          rail.floorpPanelSidebarStartFocus?.(Math.round(minutes));
        } else {
          rail.floorpPanelSidebarToggleFocusMode?.();
        }
        return {
          status: 200,
          body: { ok: true, focusMode: rail.floorpPanelSidebarIsFocusMode() },
        };
      }),
    );

    t.post(
      "/sleep-all",
      safeRoute((ctx: RouterContext): Result => {
        const rail = deps.railWindow();
        const sleepAll = bodyOf(ctx).includeChats === true
          ? rail?.floorpPanelSidebarSleepAllChats
          : rail?.floorpPanelSidebarSleepAll;
        if (!sleepAll) return NO_APP_BAR();
        return { status: 200, body: { ok: true, count: sleepAll() } };
      }),
    );

    t.get(
      "/status",
      safeRoute((): Result => {
        const claudeWindowId = deps.claudeWindowId();
        const status: TromeStatus = {
          version: Services.appinfo.version,
          buildId: Services.appinfo.appBuildID,
          osApi: { port: deps.intPref(OS_PORT_PREF, DEFAULT_OS_PORT) },
          chromeEval: deps.boolPref(CHROME_EVAL_PREF, false),
          overlay: deps.boolPref(OVERLAY_PREF, false),
          claudeWindow: claudeWindowId ? { windowId: claudeWindowId } : {},
          appBar: !!deps.railWindow(),
        };
        return { status: 200, body: status };
      }),
    );

    t.post(
      "/chrome-eval",
      safeRoute(async (ctx: RouterContext): Promise<Result> => {
        if (!deps.boolPref(CHROME_EVAL_PREF, false)) {
          return error(
            403,
            `chrome-eval is off; turn on "${CHROME_EVAL_PREF}" in Trome settings`,
          );
        }
        const code = bodyOf(ctx).code;
        if (typeof code !== "string" || !code.trim()) {
          return error(400, "code required");
        }
        try {
          const result = await deps.chromeEval(code);
          return { status: 200, body: { result: toJsonSafe(result) } };
        } catch (e) {
          const message = e instanceof Error
            ? `${e.name}: ${e.message}${e.stack ? `\n${e.stack}` : ""}`
            : String(e);
          return error(500, `chrome-eval threw: ${message}`);
        }
      }),
    );
  });
}
