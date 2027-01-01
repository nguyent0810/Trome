/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "@std/assert";
import { resolvePort, resolveToken, tokenFilePath } from "../client/auth.ts";
import { hiddenId, OsClient, TromeError } from "../client/os_client.ts";
import { startFake } from "./helpers.ts";

const env = (m: Record<string, string>) => (k: string) => m[k];

Deno.test("token: TROME_OS_TOKEN wins over FLOORP_OS_TOKEN and file", () => {
  const t = resolveToken({
    getEnv: env({ TROME_OS_TOKEN: "trome", FLOORP_OS_TOKEN: "floorp" }),
    readFile: () => "file",
  });
  assertEquals(t, { token: "trome", source: "env" });
});

Deno.test("token: FLOORP_OS_TOKEN, then file under home, then none", () => {
  assertEquals(
    resolveToken({ getEnv: env({ FLOORP_OS_TOKEN: "f" }) }).token,
    "f",
  );
  let asked = "";
  const t = resolveToken({
    getEnv: env({ USERPROFILE: "C:\\Users\\me" }),
    readFile: (p) => {
      asked = p;
      return "  abc-123\n";
    },
  });
  assertEquals(t, { token: "abc-123", source: "file" });
  assertEquals(asked, "C:\\Users\\me\\.floorp\\os-server-token");
  const none = resolveToken({
    getEnv: env({}),
    readFile: () => {
      throw new Error("x");
    },
  });
  assertEquals(none, { token: "", source: "none" });
});

Deno.test("token: unsafe characters rejected without echoing the token", () => {
  try {
    resolveToken({ getEnv: env({ TROME_OS_TOKEN: "bad token" }) });
    throw new Error("should throw");
  } catch (e) {
    assert(!(e as Error).message.includes("bad token"));
  }
});

Deno.test("port: env precedence and fallback", () => {
  assertEquals(resolvePort(env({})), 58261);
  assertEquals(
    resolvePort(env({ TROME_OS_PORT: "1234", FLOORP_OS_PORT: "99" })),
    1234,
  );
  assertEquals(resolvePort(env({ FLOORP_OS_PORT: "99" })), 99);
  assertEquals(resolvePort(env({ TROME_OS_PORT: "70000" })), 58261);
  assertEquals(tokenFilePath("/home/u"), "/home/u/.floorp/os-server-token");
});

Deno.test("client: sends bearer token, query and JSON body", async () => {
  const fake = startFake();
  try {
    const c = new OsClient({ port: fake.port, token: "tok" });
    await c.request("POST", "/tabs/instances/a/click", {
      query: { x: 1, empty: "", none: undefined },
      body: { selector: "#b" },
    });
    const r = fake.requests[0];
    assertEquals(r.auth, "Bearer tok");
    assertEquals(r.query, { x: "1" });
    assertEquals(r.body, { selector: "#b" });
  } finally {
    await fake.close();
  }
});

Deno.test("client: token file is re-read on every request", async () => {
  const fake = startFake();
  let n = 0;
  try {
    const c = new OsClient({
      port: fake.port,
      auth: { getEnv: env({ USERPROFILE: "/h" }), readFile: () => `t${++n}` },
    });
    await c.request("GET", "/health");
    await c.request("GET", "/health");
    assertEquals(fake.requests.map((r) => r.auth), ["Bearer t1", "Bearer t2"]);
  } finally {
    await fake.close();
  }
});

Deno.test("client: unreachable Trome gives an actionable message", async () => {
  const fake = startFake();
  const port = fake.port;
  await fake.close();
  const c = new OsClient({ port, token: "t" });
  const e = await assertRejects(() => c.request("GET", "/health"), TromeError);
  assertEquals(e.kind, "unreachable");
  assertStringIncludes(e.message, "floorp.os.enabled");
});

Deno.test("client: maps 401, 403, route 404, instance 404, 400, 500", async () => {
  const table: Record<string, { status: number; body: unknown }> = {
    "/a": { status: 401, body: { error: "Unauthorized" } },
    "/b": { status: 403, body: { error: "chrome eval disabled" } },
    "/c": { status: 404, body: { error: "not found" } },
    "/d": { status: 404, body: { error: "Instance not found" } },
    "/e": { status: 400, body: { error: "url required" } },
    "/f": { status: 500, body: { error: "boom" } },
  };
  const fake = startFake((r) => table[r.path]);
  try {
    const c = new OsClient({
      port: fake.port,
      auth: { getEnv: env({}), readFile: () => "filetok" },
    });
    const kinds: string[] = [];
    for (const p of Object.keys(table)) {
      const e = await assertRejects(() => c.request("GET", p), TromeError);
      kinds.push(e.kind);
      assert(!e.message.includes("filetok"), "token must not leak");
    }
    assertEquals(kinds, [
      "unauthorized",
      "forbidden",
      "route_missing",
      "not_found",
      "bad_request",
      "server",
    ]);
  } finally {
    await fake.close();
  }
});

Deno.test("client: timeout error", async () => {
  const fake = startFake(() => ({ body: {}, delayMs: 300 }));
  try {
    const c = new OsClient({ port: fake.port, token: "t" });
    const e = await assertRejects(
      () => c.request("GET", "/slow", { timeoutMs: 50 }),
      TromeError,
    );
    assertEquals(e.kind, "timeout");
  } finally {
    await new Promise((r) => setTimeout(r, 350));
    await fake.close();
  }
});

Deno.test("client: hidden ids are self-describing and route to /scraper", () => {
  const c = new OsClient({ port: 1, token: "t" });
  assertEquals(c.instancePath("a", "/text"), "/tabs/instances/a/text");
  assertEquals(hiddenId("s"), "hidden:s");
  assertEquals(
    c.instancePath("hidden:s", "/text"),
    "/scraper/instances/s/text",
  );
  assertEquals(c.instancePath("hidden:s"), "/scraper/instances/s");
});

Deno.test("client: bare 404 on an instance path asks /exists to tell gone from missing route", async () => {
  let exists = false;
  const fake = startFake((r) => {
    if (r.path.endsWith("/exists")) return { body: { exists } };
    return { status: 404, body: { error: "not found" } };
  });
  try {
    const c = new OsClient({ port: fake.port, token: "t" });
    let e = await assertRejects(
      () => c.request("GET", "/tabs/instances/x"),
      TromeError,
    );
    assertEquals(e.kind, "not_found");
    assertStringIncludes(e.message, "instance is gone");
    exists = true;
    e = await assertRejects(
      () => c.request("POST", "/tabs/instances/x/press"),
      TromeError,
    );
    assertEquals(e.kind, "route_missing");
    e = await assertRejects(() => c.request("GET", "/windows"), TromeError);
    assertEquals(e.kind, "route_missing");
    assert(fake.requests.some((r) => r.path === "/tabs/instances/x/exists"));
  } finally {
    await fake.close();
  }
});
