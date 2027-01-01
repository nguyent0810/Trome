/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// Builds the OS API route table from the browser sources
// (browser-features/modules/modules/os-server/**/routes.sys.mts) plus the
// round-9 contract (TROME-PLAN-9 "Hợp đồng route mới"), so tests fail when a
// tool calls a route that does not exist.

export interface Route {
  method: string;
  pattern: string;
}

// Generic arguments never contain "(" in these files; excluding it keeps a
// failed match from running on into the next route declaration.
const ROUTE_RE = /\.(get|post|delete)\s*(?:<[^()]*?>)?\(\s*"(\/?[^"]*)"/g;
const NAMESPACE_RE = /\.namespace\(\s*"(\/[^"]*)"/;

/** Routes declared in one routes file (paths without namespace). */
export function parseRoutes(source: string): Route[] {
  const out: Route[] = [];
  for (const m of source.matchAll(ROUTE_RE)) {
    out.push({ method: m[1].toUpperCase(), pattern: m[2] });
  }
  return out;
}

export const CONTRACT_ROUTES: Route[] = [
  ["POST", "/windows/claude"],
  ["GET", "/windows"],
  ["POST", "/tabs/instances/:id/type"],
  ["POST", "/tabs/instances/:id/press"],
  ["POST", "/tabs/instances/:id/upload-path"],
  ["POST", "/tabs/instances/:id/drop-files"],
  ["POST", "/tabs/instances/:id/keep-alive"],
  ["GET", "/browser/wait"],
  ["GET", "/trome/apps"],
  ["POST", "/trome/apps/:id/open"],
  ["POST", "/trome/apps/:id/attach"],
  ["POST", "/trome/apps/:id/mute"],
  ["POST", "/trome/apps/:id/sleep"],
  ["POST", "/trome/apps/:id/popout"],
  ["POST", "/trome/apps/:id/add-account"],
  ["POST", "/trome/inbox"],
  ["POST", "/trome/jump-unread"],
  ["POST", "/trome/focus"],
  ["POST", "/trome/sleep-all"],
  ["GET", "/trome/status"],
  ["POST", "/trome/chrome-eval"],
].map(([method, pattern]) => ({ method, pattern }));

/** Existing routes read from an os-server directory. */
export async function existingRoutes(osServerDir: URL): Promise<Route[]> {
  const read = (p: string) => Deno.readTextFile(new URL(p, osServerDir));
  const routes: Route[] = [];
  for (
    const dir of [
      "browser",
      "tabs",
      "scraper",
      "workspaces",
      "windows",
      "trome",
    ]
  ) {
    const src = await read(`${dir}/routes.sys.mts`);
    const ns = src.match(NAMESPACE_RE)?.[1] ?? "";
    for (const r of parseRoutes(src)) {
      routes.push({
        method: r.method,
        pattern: ns + (r.pattern === "/" ? "/" : r.pattern),
      });
    }
  }
  // Shared automation routes are registered under both /tabs and /scraper;
  // only /tabs gets `/instances/:id/element` (includeGetElement).
  const shared = parseRoutes(await read("shared/routes.sys.mts"));
  for (const r of shared) {
    routes.push({ method: r.method, pattern: `/tabs${r.pattern}` });
    if (r.pattern !== "/instances/:id/element") {
      routes.push({ method: r.method, pattern: `/scraper${r.pattern}` });
    }
  }
  if ((await read("server.sys.mts")).includes('"/health"')) {
    routes.push({ method: "GET", pattern: "/health" });
  }
  return routes;
}

export function matches(route: Route, method: string, path: string): boolean {
  if (route.method !== method) return false;
  const a = route.pattern.split("/");
  const b = path.split("/");
  if (a.length !== b.length) return false;
  return a.every((seg, i) => seg.startsWith(":") ? b[i] !== "" : seg === b[i]);
}

export function findRoute(
  routes: Route[],
  method: string,
  path: string,
): Route | undefined {
  return routes.find((r) => matches(r, method, path));
}
