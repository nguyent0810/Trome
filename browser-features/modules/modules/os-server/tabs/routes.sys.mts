/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * TabManager API routes for the OS Server
 *
 * Provides visible tab automation capabilities with visual feedback.
 * Uses shared route handlers for common automation operations.
 */

import type {
  Handler,
  NamespaceBuilder,
  Context as RouterContext,
} from "../router.sys.mts";
import type { ErrorResponse } from "../_os-plugin/api-spec/types.ts";
import type { TabManagerAPI, TypeMode } from "./types.ts";
import type { ActionResponse } from "../shared/types.ts";
import {
  automationUrlError,
  registerCommonAutomationRoutes,
  safeRoute,
} from "../shared/routes.sys.mts";

// Lazy import of TabManager module
const TabManagerModule = () =>
  ChromeUtils.importESModule(
    "resource://noraneko/modules/os-apis/web/TabManagerServices.sys.mjs",
  ) as { TabManagerServices: TabManagerAPI };

// -- Route registration -------------------------------------------------------

const FINGERPRINT_REGEX = /^[a-z0-9]{8}([a-z0-9]{8})?$/;
const MAX_DELAY_MS = 5_000;

type Body = Record<string, unknown> | null;

/**
 * Wrap a namespace so every POST on `/instances/:id/...` honours
 * `"focus": true` in its JSON body by focusing the instance first. Nothing
 * focuses by default: focusing takes the OS foreground from the user.
 */
export function withFocusOption(
  ns: NamespaceBuilder,
  focus: (instanceId: string) => void,
): NamespaceBuilder {
  const wrapped = Object.create(ns) as NamespaceBuilder;
  wrapped.post = function <Req, Res>(
    seg: string,
    handler: Handler<Req, Res>,
  ) {
    ns.post<Req, Res>(seg, (ctx: RouterContext<Req>) => {
      const id = ctx.params.id;
      if (id && (ctx.json() as Body)?.focus === true) {
        try {
          focus(id);
        } catch {
          // The handler reports a missing instance itself.
        }
      }
      return handler(ctx);
    });
    return wrapped;
  };
  return wrapped;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function optionalBool(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function clampDelay(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.min(Math.max(Math.floor(value), 0), MAX_DELAY_MS);
}

type Target =
  | { ok: true; selector: string | undefined }
  | { ok: false; status: number; error: string };

/**
 * Optional target: `selector` wins, then `fingerprint` (resolved to a
 * selector), else undefined (the route's own default target).
 */
async function optionalTarget(
  service: TabManagerAPI,
  instanceId: string,
  body: Body,
): Promise<Target> {
  const selector = optionalString(body?.selector);
  if (selector) return { ok: true, selector };
  const fingerprint = optionalString(body?.fingerprint);
  if (!fingerprint) return { ok: true, selector: undefined };
  if (!FINGERPRINT_REGEX.test(fingerprint)) {
    return { ok: false, status: 400, error: "Invalid fingerprint format" };
  }
  const resolved = await service.resolveFingerprint?.(instanceId, fingerprint);
  if (!resolved) {
    return { ok: false, status: 404, error: "fingerprint not found" };
  }
  return { ok: true, selector: resolved };
}

function pathsOf(body: Body): string[] | null {
  const paths = body?.paths;
  if (!Array.isArray(paths) || paths.length === 0) return null;
  if (!paths.every((p) => typeof p === "string" && p.length > 0)) return null;
  return paths as string[];
}

export function registerTabRoutes(api: NamespaceBuilder): void {
  api.namespace("/tabs", (raw: NamespaceBuilder) => {
    const t = withFocusOption(
      raw,
      (id) => TabManagerModule().TabManagerServices.focusInstance(id),
    );
    // -- Tab-specific routes --

    // Check if instance exists (lightweight — no IPC, no DOM access)
    t.get("/instances/:id/exists", (ctx: RouterContext) => {
      const { TabManagerServices } = TabManagerModule();
      const exists = TabManagerServices.hasInstance(ctx.params.id);
      return { status: 200, body: { exists } };
    });

    // List all tabs
    t.get("/list", async () => {
      const { TabManagerServices } = TabManagerModule();
      const tabs = await TabManagerServices.listTabs();
      return { status: 200, body: tabs };
    });

    // Create a new tab instance (URL required).
    // windowId: "claude" | "user" | <windowId>. Left out, the tab opens in
    // the user's window with the control overlay, as before round 9.
    t.post<
      {
        url: string;
        inBackground?: boolean;
        waitForLoad?: boolean;
        windowId?: string;
        keepAlive?: boolean;
        overlay?: boolean;
      },
      { instanceId: string } | ErrorResponse
    >(
      "/instances",
      safeRoute(async (ctx: RouterContext) => {
        const json = ctx.json() as Body;
        const url = optionalString(json?.url);
        if (!url) {
          return { status: 400, body: { error: "url required" } };
        }
        const urlError = automationUrlError(url);
        if (urlError) {
          return { status: 400, body: { error: urlError } };
        }
        if (json?.windowId !== undefined && !optionalString(json.windowId)) {
          return { status: 400, body: { error: "windowId must be a string" } };
        }
        const windowId = optionalString(json?.windowId);
        const { TabManagerServices } = TabManagerModule();
        let id: string;
        try {
          id = await TabManagerServices.createInstance(url, {
            // Old default: background tab. In the Claude window the service
            // selects the new tab unless told otherwise.
            inBackground: optionalBool(json?.inBackground) ??
              (windowId === undefined ? true : undefined),
            waitForLoad: optionalBool(json?.waitForLoad),
            windowId,
            keepAlive: optionalBool(json?.keepAlive),
            overlay: optionalBool(json?.overlay),
          });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (/^Window not found/.test(msg)) {
            return { status: 404, body: { error: msg } };
          }
          throw e;
        }
        return { status: 200, body: { instanceId: id } };
      }),
    );

    // Attach to existing tab. Without overlay/keepAlive it behaves as before
    // (overlay shown).
    t.post<
      { browserId: string; overlay?: boolean; keepAlive?: boolean },
      { instanceId: string | null } | ErrorResponse
    >("/attach", safeRoute(async (ctx: RouterContext) => {
      const json = ctx.json() as Body;
      const browserId = json?.browserId;
      if (typeof browserId !== "string" && typeof browserId !== "number") {
        return { status: 400, body: { error: "browserId required" } };
      }
      const overlay = optionalBool(json?.overlay);
      const keepAlive = optionalBool(json?.keepAlive);
      const { TabManagerServices } = TabManagerModule();
      const id = await TabManagerServices.attachToTab(
        String(browserId),
        overlay === undefined && keepAlive === undefined
          ? undefined
          : { overlay, keepAlive },
      );
      return { status: 200, body: { instanceId: id } };
    }));

    // -- Round 9: trusted input, uploads by path, keep-alive --

    // Type text with trusted key events (isTrusted = true).
    t.post<unknown, unknown>("/instances/:id/type", safeRoute(async (ctx: RouterContext) => {
      const json = ctx.json() as Body;
      if (typeof json?.text !== "string") {
        return { status: 400, body: { error: "text required" } };
      }
      const rawMode = json.mode ?? "trusted";
      if (rawMode !== "trusted" && rawMode !== "dom" && rawMode !== "ime") {
        return {
          status: 400,
          body: { error: "mode must be \"trusted\", \"ime\" or \"dom\"" },
        };
      }
      const { TabManagerServices } = TabManagerModule();
      const target = await optionalTarget(TabManagerServices, ctx.params.id, json);
      if (!target.ok) {
        return { status: target.status, body: { error: target.error } };
      }
      const result = await TabManagerServices.typeText(
        ctx.params.id,
        target.selector,
        json.text,
        {
          mode: rawMode as TypeMode,
          delayMs: clampDelay(json.delayMs),
          clear: optionalBool(json.clear),
        },
      );
      return { status: 200, body: result };
    }));

    // Press keys: "Control+A", "Enter", "Shift+Tab", "Control+A Backspace".
    t.post<unknown, unknown>("/instances/:id/press", safeRoute(async (ctx: RouterContext) => {
      const json = ctx.json() as Body;
      const keys = optionalString(json?.keys);
      if (!keys) {
        return { status: 400, body: { error: "keys required" } };
      }
      const { TabManagerServices } = TabManagerModule();
      const target = await optionalTarget(TabManagerServices, ctx.params.id, json);
      if (!target.ok) {
        return { status: target.status, body: { error: target.error } };
      }
      const result = await TabManagerServices.pressKeys(ctx.params.id, keys, {
        selector: target.selector,
        delayMs: clampDelay(json?.delayMs),
      });
      if (result.stage === "bad-keys") {
        return { status: 400, body: { error: result.error ?? "bad keys" } };
      }
      return { status: 200, body: result };
    }));

    // Attach files from disk to a file input (no bytes over IPC).
    t.post<unknown, unknown>(
      "/instances/:id/upload-path",
      safeRoute(async (ctx: RouterContext) => {
        const json = ctx.json() as Body;
        const paths = pathsOf(json);
        if (!paths) {
          return { status: 400, body: { error: "paths (string[]) required" } };
        }
        const { TabManagerServices } = TabManagerModule();
        const target = await optionalTarget(
          TabManagerServices,
          ctx.params.id,
          json,
        );
        if (!target.ok) {
          return { status: target.status, body: { error: target.error } };
        }
        const result = await TabManagerServices.uploadFiles(
          ctx.params.id,
          target.selector,
          paths,
        );
        if (result.stage === "bad-paths") {
          return { status: 400, body: { error: result.error ?? "bad paths" } };
        }
        return { status: 200, body: result };
      }),
    );

    // Drop files from disk on a drop zone.
    t.post<unknown, unknown>(
      "/instances/:id/drop-files",
      safeRoute(async (ctx: RouterContext) => {
        const json = ctx.json() as Body;
        const paths = pathsOf(json);
        if (!paths) {
          return { status: 400, body: { error: "paths (string[]) required" } };
        }
        const { TabManagerServices } = TabManagerModule();
        const target = await optionalTarget(
          TabManagerServices,
          ctx.params.id,
          json,
        );
        if (!target.ok) {
          return { status: target.status, body: { error: target.error } };
        }
        const result = await TabManagerServices.dropFiles(
          ctx.params.id,
          target.selector,
          paths,
        );
        if (result.stage === "bad-paths") {
          return { status: 400, body: { error: result.error ?? "bad paths" } };
        }
        return { status: 200, body: result };
      }),
    );

    // Keep the page running as if on screen (per tab).
    t.post<unknown, unknown>(
      "/instances/:id/keep-alive",
      safeRoute((ctx: RouterContext) => {
        const json = ctx.json() as Body;
        const enabled = optionalBool(json?.enabled);
        if (enabled === undefined) {
          return { status: 400, body: { error: "enabled (boolean) required" } };
        }
        const { TabManagerServices } = TabManagerModule();
        const now = TabManagerServices.setKeepAlive(ctx.params.id, enabled);
        return { status: 200, body: { ok: true, keepAlive: now } };
      }),
    );

    t.get<unknown, unknown>(
      "/instances/:id/keep-alive",
      safeRoute((ctx: RouterContext) => {
        const { TabManagerServices } = TabManagerModule();
        if (!TabManagerServices.hasInstance(ctx.params.id)) {
          return {
            status: 404,
            body: { error: `Instance not found: ${ctx.params.id}` },
          };
        }
        return {
          status: 200,
          body: { keepAlive: TabManagerServices.isKeepAlive(ctx.params.id) },
        };
      }),
    );

    // Get instance info
    t.get("/instances/:id", async (ctx: RouterContext) => {
      const { TabManagerServices } = TabManagerModule();
      const info = await TabManagerServices.getInstanceInfo(ctx.params.id);
      return { status: 200, body: info };
    });

    // Destroy instance (async cleanup, does not close the tab)
    t.delete<unknown, ActionResponse>("/instances/:id", safeRoute(async (ctx: RouterContext) => {
      const { TabManagerServices } = TabManagerModule();
      await TabManagerServices.destroyInstance(ctx.params.id);
      return { status: 200, body: { ok: true } };
    }));

    // Close tab (destroys instance AND closes the actual browser tab)
    t.post<unknown, ActionResponse>("/instances/:id/close", safeRoute(async (ctx: RouterContext) => {
      const { TabManagerServices } = TabManagerModule();
      await TabManagerServices.closeTab(ctx.params.id);
      return { status: 200, body: { ok: true } };
    }));

    // -- Common automation routes --
    registerCommonAutomationRoutes(
      t,
      () => TabManagerModule().TabManagerServices,
      { includeGetElement: true },
    );
  });
}
