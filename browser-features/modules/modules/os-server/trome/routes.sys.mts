/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Trome routes of the OS server: the sidebar apps (Zalo, Messenger, Gmail…)
 * and privileged evaluation. They drive the app bars browser windows
 * publish (panel-sidebar/utils/panel-rail-api.ts). Each window loads its own
 * copy of an app: an app is served from the window where it is loaded, else
 * the preload owner, else the most recent window; never the Claude window.
 * Unread data is counts and dots only.
 *
 * - GET  /trome/apps                      -> TromeApp[]
 * - POST /trome/apps/:id/open             -> { ok }  (most recent window)
 * - POST /trome/apps/:id/attach           -> { instanceId }
 *        { overlay?, keepAlive?, hold? }  Loads a sleeping app out of view
 *        first; a popped-out app is attached in its floating window. The app
 *        is held awake (hold, default true) until the instance ends
 *        ("trome-os-instance-destroyed") or the app is put to sleep.
 * - POST /trome/apps/:id/mute             { until: hour|morning|forever|off }
 * - POST /trome/apps/:id/sleep            -> { ok }  (also releases holds)
 * - POST /trome/apps/:id/popout           -> { ok }
 * - POST /trome/apps/:id/add-account      -> { ok }
 * - POST /trome/inbox                     -> { ok }
 * - POST /trome/jump-unread               -> { ok, id? }
 * - POST /trome/focus    { minutes?, stop? } -> { ok, focusMode }
 * - POST /trome/sleep-all { includeChats? }  -> { ok, count }  (held apps
 *        are skipped)
 * - GET  /trome/status                    -> TromeStatus
 * - POST /trome/chrome-eval { code, async? } -> { result, truncated? }
 *        (403 unless trome.mcp.chromeEval.enabled; `async: true` runs the
 *        code as an async function body, so it may `await` and `return`)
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
import {
  describeError,
  holdForInstance,
  releaseApp,
  toJsonSafe,
  windowForApp,
} from "./host.sys.mts";

type Body = Record<string, unknown>;
type Result = HttpResult<unknown>;

const MUTE_UNTIL: readonly TromeMuteUntil[] = [
  "hour",
  "morning",
  "forever",
  "off",
];

const MAX_FOCUS_MINUTES = 24 * 60;
/** Largest chrome-eval result sent back (characters of JSON). */
export const MAX_EVAL_RESULT_CHARS = 1_000_000;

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
    held: entry.held === true,
  };
}

/**
 * One list over every window: the order and settings of the user's most
 * recent window; loaded, title and counts from a window where the app is
 * loaded; selected from the most recent window; held anywhere.
 */
export function mergeApps(
  perWindow: readonly (readonly RailEntryDetails[])[],
): TromeApp[] {
  const [first, ...rest] = perWindow;
  if (!first) return [];
  return first.map((entry) => {
    const all = [
      entry,
      ...rest.map((list) => list.find((e) => e.id === entry.id)),
    ]
      .filter((e): e is RailEntryDetails => !!e);
    const live = all.find((e) => e.loaded) ?? entry;
    return toTromeApp({
      ...live,
      selected: entry.selected,
      held: all.some((e) => e.held === true),
    });
  });
}

/** A result no larger than MAX_EVAL_RESULT_CHARS of JSON. */
export function capResult(result: unknown): {
  result: unknown;
  truncated?: true;
} {
  const safe = toJsonSafe(result);
  const text = JSON.stringify(safe) ?? "null";
  if (text.length <= MAX_EVAL_RESULT_CHARS) return { result: safe };
  return { result: text.slice(0, MAX_EVAL_RESULT_CHARS), truncated: true };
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

/**
 * After a fresh load the panel's browser exists before its page does: it
 * still shows about:blank. Tools used right after attach (wait for an
 * element, type) would act on that blank document, so wait (bounded) for
 * the first real document. Objects without webProgress/currentURI (tests)
 * count as loaded.
 */
async function waitForFirstDocument(
  browser: XULBrowserElement,
  deadline: number,
): Promise<void> {
  const b = browser as XULBrowserElement & {
    webProgress?: { isLoadingDocument: boolean } | null;
    currentURI?: { spec: string } | null;
  };
  for (;;) {
    const loading = b.webProgress?.isLoadingDocument ?? false;
    const blank = b.currentURI?.spec === "about:blank";
    if (!loading && !blank) return;
    if (Date.now() >= deadline) return;
    await sleep(100);
  }
}

export function registerTromeRoutes(
  api: NamespaceBuilder,
  deps: TromeRouteDeps,
): void {
  /** The windows, the app's window and the app, or the error to answer. */
  function withApp(
    id: string,
  ):
    | {
      ok: true;
      windows: RailWindow[];
      rail: RailWindow;
      recent: RailWindow;
      app: RailEntryDetails;
    }
    | { ok: false; result: Result } {
    const windows = deps.railWindows();
    const recent = windows[0];
    const details = recent?.floorpPanelSidebarAppDetails?.();
    if (!recent || !details) return { ok: false, result: NO_APP_BAR() };
    const app = details.find((entry) => entry.id === id);
    if (!app) return { ok: false, result: unknownApp(id) };
    const rail = windowForApp(windows, id) ?? recent;
    return { ok: true, windows, rail, recent, app };
  }

  api.namespace("/trome", (t: NamespaceBuilder) => {
    t.get(
      "/apps",
      safeRoute((): Result => {
        const lists = deps.railWindows()
          .map((win) => win.floorpPanelSidebarAppDetails?.())
          .filter((list): list is RailEntryDetails[] => !!list);
        if (!lists.length) return NO_APP_BAR();
        return { status: 200, body: mergeApps(lists) };
      }),
    );

    t.post(
      "/apps/:id/open",
      safeRoute((ctx: RouterContext): Result => {
        const found = withApp(ctx.params.id);
        if (!found.ok) return found.result;
        const ok = found.recent.floorpPanelSidebarOpen?.(found.app.id) ?? false;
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
          // Load a sleeping app out of view; without that, show it.
          const started = rail.floorpPanelSidebarLoad
            ? rail.floorpPanelSidebarLoad(app.id)
            : rail.floorpPanelSidebarOpen?.(app.id) ?? false;
          if (!started) return error(409, `Could not load app: ${app.id}`);
          const deadline = Date.now() + deps.attachLoadTimeoutMs;
          browser = await waitForContentBrowser(
            rail,
            app.id,
            deps.attachLoadTimeoutMs,
          );
          if (!browser) {
            return error(504, `App did not load in time: ${app.id}`);
          }
          await waitForFirstDocument(browser, deadline);
        }
        const instanceId = await attacher.attachToBrowser(browser, {
          overlay: typeof body.overlay === "boolean"
            ? body.overlay
            : deps.boolPref(OVERLAY_PREF, false),
          ...(typeof body.keepAlive === "boolean"
            ? { keepAlive: body.keepAlive }
            : {}),
        });
        if (body.hold !== false && !app.poppedOut) {
          holdForInstance(rail, app.id, instanceId);
        }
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
          ? found.recent.floorpPanelSidebarUnmuteApp?.(found.app.id) ?? false
          : found.recent.floorpPanelSidebarMuteApp?.(found.app.id, known) ??
            false;
        return { status: 200, body: { ok } };
      }),
    );

    t.post(
      "/apps/:id/sleep",
      safeRoute((ctx: RouterContext): Result => {
        const found = withApp(ctx.params.id);
        if (!found.ok) return found.result;
        releaseApp(found.app.id);
        let ok = false;
        for (const win of found.windows) {
          if (!win.floorpPanelSidebarSleep) continue;
          ok = win.floorpPanelSidebarSleep(found.app.id) || ok;
        }
        return { status: 200, body: { ok } };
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
        const ok = found.recent.floorpPanelSidebarAddAccount?.(found.app.id) ??
          false;
        return { status: 200, body: { ok } };
      }),
    );

    t.post(
      "/inbox",
      safeRoute((): Result => {
        const rail = deps.railWindows()[0];
        if (!rail?.floorpPanelSidebarOpenInbox) return NO_APP_BAR();
        rail.floorpPanelSidebarOpenInbox();
        return { status: 200, body: { ok: true } };
      }),
    );

    t.post(
      "/jump-unread",
      safeRoute((): Result => {
        const rail = deps.railWindows()[0];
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
        const rail = deps.railWindows()[0];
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
        const windows = deps.railWindows();
        const chats = bodyOf(ctx).includeChats === true;
        let count = 0;
        let any = false;
        for (const win of windows) {
          const sleepAll = chats
            ? win.floorpPanelSidebarSleepAllChats
            : win.floorpPanelSidebarSleepAll;
          if (!sleepAll) continue;
          any = true;
          count += sleepAll();
        }
        if (!any) return NO_APP_BAR();
        return { status: 200, body: { ok: true, count } };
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
          appBar: deps.railWindows().length > 0,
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
        const body = bodyOf(ctx);
        const code = body.code;
        if (typeof code !== "string" || !code.trim()) {
          return error(400, "code required");
        }
        try {
          const result = await deps.chromeEval(code, {
            async: body.async === true,
          });
          return { status: 200, body: capResult(result) };
        } catch (e) {
          return error(500, `chrome-eval threw: ${describeError(e)}`);
        }
      }),
    );
  });
}
