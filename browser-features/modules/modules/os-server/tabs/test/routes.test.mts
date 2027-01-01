// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { createApi, Router } from "../../router.sys.mts";
import type { Context, HttpResult } from "../../router.sys.mts";
import { registerTabRoutes, withFocusOption } from "../routes.sys.mts";
import { registerWindowRoutes } from "../../windows/routes.sys.mts";
import { registerBrowserRoutes } from "../../browser/routes.sys.mts";
import { corsPreflight, jsonResponse } from "../../http/utils.sys.mts";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../../../chrome/test/utils/test_harness.ts";

function router(): Router {
  const r = new Router();
  const api = createApi(r);
  registerTabRoutes(api);
  registerWindowRoutes(api);
  registerBrowserRoutes(api);
  return r;
}

async function call(
  method: "GET" | "POST",
  url: string,
  body?: unknown,
): Promise<HttpResult<Record<string, unknown>>> {
  const r = router();
  const u = new URL(`http://localhost${url}`);
  const match = r.match(method, u.pathname);
  assert(match, `route ${method} ${u.pathname} exists`);
  const ctx: Context = {
    method,
    pathname: u.pathname,
    searchParams: u.searchParams,
    headers: {},
    body: new Uint8Array(),
    params: match!.params,
    json: (() => body ?? null) as Context["json"],
  };
  return await match!.handler(ctx) as HttpResult<Record<string, unknown>>;
}

function testRoutesExist(): void {
  const r = router();
  for (
    const [m, p] of [
      ["POST", "/windows/claude"],
      ["GET", "/windows"],
      ["POST", "/tabs/instances/x/type"],
      ["POST", "/tabs/instances/x/press"],
      ["POST", "/tabs/instances/x/upload-path"],
      ["POST", "/tabs/instances/x/drop-files"],
      ["POST", "/tabs/instances/x/keep-alive"],
      ["GET", "/tabs/instances/x/keep-alive"],
      ["GET", "/browser/wait"],
      ["POST", "/tabs/instances/x/uploadFile"],
      ["POST", "/tabs/instances/x/pressKey"],
    ] as const
  ) {
    assert(r.match(m, p), `${m} ${p} registered`);
  }
}

async function testValidation(): Promise<void> {
  const cases: Array<[string, unknown, string]> = [
    ["/tabs/instances/x/type", { selector: "#a" }, "text required"],
    ["/tabs/instances/x/type", { text: "a", mode: "fast" }, "bad mode"],
    ["/tabs/instances/x/press", {}, "keys required"],
    ["/tabs/instances/x/upload-path", { paths: [] }, "empty paths"],
    ["/tabs/instances/x/upload-path", { paths: "C:\\a" }, "paths not array"],
    ["/tabs/instances/x/drop-files", { paths: [1] }, "paths not strings"],
    ["/tabs/instances/x/keep-alive", { enabled: "yes" }, "enabled boolean"],
    ["/tabs/instances", { url: "https://a.test", windowId: 3 }, "windowId"],
    ["/windows/claude", { show: "yes" }, "show boolean"],
  ];
  for (const [path, body, label] of cases) {
    const res = await call("POST", path, body);
    assertEquals(res.status, 400, label);
  }
  const wait = await call("GET", "/browser/wait?event=bogus");
  assertEquals(wait.status, 400, "wait rejects an unknown event");
}

async function testFocusOption(): Promise<void> {
  const r = new Router();
  const focused: string[] = [];
  createApi(r).namespace("/tabs", (ns) => {
    const t = withFocusOption(ns, (id) => focused.push(id));
    t.post("/instances/:id/click", () => ({ status: 200, body: { ok: true } }));
  });
  const match = r.match("POST", "/tabs/instances/abc/click")!;
  const ctx = (body: unknown): Context => ({
    method: "POST",
    pathname: "/tabs/instances/abc/click",
    searchParams: new URLSearchParams(),
    headers: {},
    body: new Uint8Array(),
    params: match.params,
    json: (() => body) as Context["json"],
  });
  await match.handler(ctx({ selector: "#b" }));
  assertEquals(focused.length, 0, "no focus by default");
  await match.handler(ctx({ selector: "#b", focus: false }));
  assertEquals(focused.length, 0, "focus:false does not focus");
  await match.handler(ctx({ selector: "#b", focus: true }));
  assertEquals(focused.join(), "abc", "focus:true focuses that instance");
}

function testNoCorsHeaders(): void {
  assert(
    !/Access-Control-Allow-Origin/i.test(jsonResponse(200, { ok: true })),
    "JSON responses carry no CORS allow-origin",
  );
  assert(
    !/Access-Control-Allow-Origin/i.test(corsPreflight()),
    "preflight answers without CORS allow-origin",
  );
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "round 9 routes exist", fn: testRoutesExist },
    { name: "validation errors are 400", fn: testValidation },
    { name: "focus option", fn: testFocusOption },
    { name: "no CORS headers", fn: testNoCorsHeaders },
  ];
  await runTests("tabs/routes.test.mts", tests);
}
