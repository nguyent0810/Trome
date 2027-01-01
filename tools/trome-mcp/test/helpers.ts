/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  createDeps,
  createTromeServer,
  type ServerOptions,
} from "../server.ts";

export interface Recorded {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
  auth: string | null;
}

export type FakeHandler = (
  r: Recorded,
) => { status?: number; body?: unknown; delayMs?: number } | undefined;

export interface FakeServer {
  port: number;
  url: string;
  requests: Recorded[];
  close(): Promise<void>;
}

export const PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** Default OS API answers, shaped like the real routes. */
export const osDefaults: FakeHandler = (r) => {
  const k = `${r.method} ${r.path}`;
  if (k === "GET /health") return { body: { status: "ok" } };
  if (k === "POST /tabs/instances") return { body: { instanceId: "tab-1" } };
  if (k === "POST /scraper/instances") return { body: { instanceId: "scr-1" } };
  if (k === "POST /tabs/attach") return { body: { instanceId: "tab-att" } };
  if (k === "GET /tabs/list") {
    return {
      body: [{
        browserId: "7",
        windowId: "w1",
        url: "https://a.test/",
        title: "A",
        selected: true,
        pinned: false,
      }],
    };
  }
  if (/screenshot/i.test(r.path)) {
    return { body: { image: `data:image/png;base64,${PNG_B64}` } };
  }
  if (r.path.endsWith("/evaluate")) {
    return { body: { success: true, result: [0, 500], resultType: "array" } };
  }
  if (r.path.endsWith("/exists")) return { body: { exists: true } };
  if (r.path.endsWith("/text")) {
    return { body: { text: "# Hello\n" + "x".repeat(100) } };
  }
  if (r.path.endsWith("/html")) {
    return { body: { html: "<p>" + "y".repeat(100) + "</p>" } };
  }
  if (k === "POST /windows/claude") {
    return {
      body: { windowId: "claude-1", created: true, state: "minimized" },
    };
  }
  if (k === "GET /browser/wait") {
    return { body: { matched: true, event: { type: r.query.event } } };
  }
  return { body: { ok: true } };
};

export function startFake(handler: FakeHandler = osDefaults): FakeServer {
  const requests: Recorded[] = [];
  const server = Deno.serve({
    hostname: "127.0.0.1",
    port: 0,
    onListen: () => {},
  }, async (req) => {
    const url = new URL(req.url);
    const raw = await req.text();
    let body: unknown = undefined;
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = raw;
      }
    }
    const rec: Recorded = {
      method: req.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body,
      auth: req.headers.get("authorization"),
    };
    requests.push(rec);
    const out = handler(rec) ?? osDefaults(rec) ?? {};
    if (out.delayMs) await new Promise((r) => setTimeout(r, out.delayMs));
    return Response.json(out.body ?? {}, { status: out.status ?? 200 });
  });
  const port = (server.addr as Deno.NetAddr).port;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => server.shutdown(),
  };
}

export interface Harness {
  client: Client;
  fake: FakeServer;
  deps: ReturnType<typeof createDeps>;
  close(): Promise<void>;
}

/** MCP client ↔ Trome server (in memory) ↔ fake OS API (HTTP). */
export async function harness(
  handler?: FakeHandler,
  opts: ServerOptions = {},
): Promise<Harness> {
  const fake = startFake(handler);
  const so: ServerOptions = {
    ...opts,
    client: { port: fake.port, token: "test-token", ...opts.client },
  };
  const deps = createDeps(so);
  const server = createTromeServer(so, deps);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(ct);
  return {
    client,
    fake,
    deps,
    close: async () => {
      await deps.youtube.dispose();
      await client.close();
      await server.close();
      await fake.close();
    },
  };
}

export type CallResult = {
  content: Array<
    { type: string; text?: string; data?: string; mimeType?: string }
  >;
  isError?: boolean;
};

export async function call(
  h: Harness,
  name: string,
  args: Record<string, unknown> = {},
): Promise<CallResult> {
  return (await h.client.callTool({ name, arguments: args })) as CallResult;
}

export function lastRequest(h: Harness): Recorded {
  const r = h.fake.requests.at(-1);
  if (!r) throw new Error("no request recorded");
  return r;
}
