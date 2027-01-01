/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  backoffMs,
  CHUNK_QUANTUM,
  parseRangeEnd,
  resumableUpload,
  type UploadSource,
} from "../youtube/resumable.ts";

type Fault =
  | "ok"
  | "503"
  | "503-retry-after"
  | "throw"
  | "partial"
  | "404"
  | "401"
  | "400";

/** In-memory resumable-upload server reached through a fake fetch. */
function fakeUploadServer(total: number, faults: Fault[] = []) {
  let sessions = 0;
  let stored = new Uint8Array(0);
  const log: string[] = [];
  const range =
    () => (stored.length
      ? { Range: `bytes=0-${stored.length - 1}` }
      : undefined);
  const fetchFn =
    (async (input: string | URL | Request, init?: RequestInit) => {
      await Promise.resolve(); // behave like a real async fetch
      const url = String(input);
      const h = new Headers(init?.headers);
      const cr = h.get("Content-Range") ?? "";
      log.push(`${url} ${cr} ${h.get("Authorization")}`);
      if (!url.endsWith(`/s${sessions}`)) {
        return new Response("old session", { status: 404 });
      }
      const fault = cr.startsWith("bytes */") ? undefined : faults.shift();
      if (fault === "throw") throw new TypeError("connection reset");
      if (fault === "503") return new Response("busy", { status: 503 });
      if (fault === "503-retry-after") {
        return new Response("busy", {
          status: 503,
          headers: { "Retry-After": "2" },
        });
      }
      if (fault === "404") {
        sessions++; // the old session is gone, with its bytes
        stored = new Uint8Array(0);
        return new Response("expired", { status: 404 });
      }
      if (fault === "401") return new Response("auth", { status: 401 });
      if (fault === "400") {
        return new Response('{"error":{"message":"bad"}}', { status: 400 });
      }
      if (cr.startsWith("bytes */")) {
        if (stored.length === total) {
          return Response.json({ id: "vid" }, { status: 201 });
        }
        return new Response(null, { status: 308, headers: range() });
      }
      const m = cr.match(/bytes (\d+)-(\d+)\/(\d+)/)!;
      const first = Number(m[1]);
      const body = new Uint8Array(init!.body as Uint8Array);
      assertEquals(
        first,
        stored.length,
        "chunk must start right after stored bytes",
      );
      assertEquals(Number(m[2]) - first + 1, body.length);
      const keep = fault === "partial" ? body.subarray(0, CHUNK_QUANTUM) : body;
      const next = new Uint8Array(stored.length + keep.length);
      next.set(stored);
      next.set(keep, stored.length);
      stored = next;
      if (stored.length === total) {
        return Response.json({ id: "vid" }, { status: 200 });
      }
      return new Response(null, { status: 308, headers: range() });
    }) as typeof fetch;
  return {
    fetch: fetchFn,
    log,
    get stored() {
      return stored;
    },
    get sessions() {
      return sessions;
    },
  };
}

function memSource(size: number): UploadSource & { data: Uint8Array } {
  const data = new Uint8Array(size);
  for (let i = 0; i < size; i++) data[i] = (i * 31) % 251;
  return {
    size,
    data,
    read: (o, l) => Promise.resolve(data.slice(o, o + l)),
  };
}

function setup(size: number, faults: Fault[] = []) {
  const srv = fakeUploadServer(size, faults);
  // start() must return the *current* session URI.
  let current = 0;
  const start = () => {
    current = srv.sessions;
    return Promise.resolve(`https://up.test/s${current}`);
  };
  const src = memSource(size);
  const sleeps: number[] = [];
  const tokens: boolean[] = [];
  const progress: number[] = [];
  const run = (extra: Partial<Parameters<typeof resumableUpload>[0]> = {}) =>
    resumableUpload({
      start,
      source: src,
      contentType: "video/mp4",
      getToken: (force) => {
        tokens.push(!!force);
        return Promise.resolve(force ? "fresh" : "tok");
      },
      fetch: srv.fetch,
      chunkSize: CHUNK_QUANTUM,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
      onProgress: (s) => {
        progress.push(s);
      },
      ...extra,
    });
  return { srv, src, sleeps, tokens, progress, run };
}

const SIZE = 4 * CHUNK_QUANTUM + 100;

Deno.test("clean upload: quantum-sized chunks, last chunk short, progress to total", async () => {
  const t = setup(SIZE);
  const res = await t.run();
  assertEquals(res, { id: "vid" });
  assertEquals(t.srv.stored, t.src.data);
  assertEquals(t.srv.log.length, 5);
  assert(
    t.srv.log[4].includes(`bytes ${4 * CHUNK_QUANTUM}-${SIZE - 1}/${SIZE}`),
  );
  assertEquals(t.progress.at(-1), SIZE);
  for (let i = 1; i < t.progress.length; i++) {
    assert(t.progress[i] >= t.progress[i - 1]);
  }
});

Deno.test("chunk size is rounded to a multiple of 256 KiB", async () => {
  const t = setup(SIZE);
  await t.run({ chunkSize: 300 * 1024 });
  assert(t.srv.log[0].includes(`bytes 0-${CHUNK_QUANTUM - 1}/`));
});

Deno.test("server keeps only part of a chunk: resume from Range", async () => {
  const t = setup(SIZE, ["partial"]);
  await t.run({ chunkSize: 2 * CHUNK_QUANTUM });
  assertEquals(t.srv.stored, t.src.data);
  assert(t.srv.log[1].includes(`bytes ${CHUNK_QUANTUM}-`));
});

Deno.test("503 with Retry-After: wait, query status, continue", async () => {
  const t = setup(SIZE, ["503-retry-after"]);
  await t.run();
  assertEquals(t.sleeps, [2000]);
  assert(t.srv.log[1].includes(`bytes */${SIZE}`), "status query after error");
  assertEquals(t.srv.stored, t.src.data);
});

Deno.test("lost connection and plain 503: exponential backoff then resume", async () => {
  const t = setup(SIZE, ["throw", "503"]);
  await t.run();
  assertEquals(t.sleeps, [1000, 2000]);
  assertEquals(t.srv.stored, t.src.data);
});

Deno.test("404 session expired: new session from byte 0", async () => {
  const t = setup(SIZE, ["ok", "404"]);
  await t.run();
  assertEquals(t.srv.sessions, 1);
  assert(
    t.srv.log.some((l) => l.includes("/s1 bytes 0-")),
    "restarted at byte 0 on the new session",
  );
  assertEquals(t.progress.includes(0), true);
});

Deno.test("401 refreshes the token and retries", async () => {
  const t = setup(SIZE, ["401"]);
  await t.run();
  assert(t.tokens.includes(true));
  assert(t.srv.log.some((l) => l.endsWith("Bearer fresh")));
  assertEquals(t.srv.stored, t.src.data);
});

Deno.test("gives up after maxRetries; non-retryable 400 fails at once", async () => {
  const t = setup(SIZE, ["503", "503", "503"]);
  await assertRejects(() => t.run({ maxRetries: 2 }), Error, "503");
  const u = setup(SIZE, ["400"]);
  await assertRejects(() => u.run(), Error, "HTTP 400");
  const empty = setup(0);
  await assertRejects(() => empty.run(), Error, "empty");
});

Deno.test("parseRangeEnd and backoffMs", () => {
  assertEquals(parseRangeEnd(null), 0);
  assertEquals(parseRangeEnd("bytes=0-524287"), 524288);
  assertEquals(backoffMs(0, null), 1000);
  assertEquals(backoffMs(3, null), 8000);
  assertEquals(backoffMs(10, null), 60000);
  assertEquals(backoffMs(0, "5"), 5000);
});
