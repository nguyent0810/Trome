/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// YouTube service against a fake Google (token + Data API + upload) server.

import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "@std/assert";
import { parseClientSecret } from "../youtube/oauth.ts";
import { type BrowserOpener, YouTubeService } from "../youtube/service.ts";
import { harness } from "./helpers.ts";

interface Seen {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Headers;
  text: string;
  bytes: number;
}

function b64url(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-")
    .replace(/\//g, "_").replace(/=+$/, "");
}

/** Fake Google endpoints. Returns state for assertions. */
function fakeGoogle() {
  const seen: Seen[] = [];
  let uploaded = 0;
  let total = 0;
  const state = {
    challenge: "",
    refreshCount: 0,
    refreshDelayMs: 0,
    initFailures: 0,
    sessionGate: null as Promise<void> | null,
    invalidGrant: false,
    videoStatus: {
      privacyStatus: "public",
      embeddable: true,
      license: "youtube",
      publicStatsViewable: true,
      selfDeclaredMadeForKids: false,
      uploadStatus: "processed",
    } as Record<string, unknown>,
  };
  const server = Deno.serve({
    hostname: "127.0.0.1",
    port: 0,
    onListen: () => {},
  }, async (req) => {
    const url = new URL(req.url);
    const buf = await req.arrayBuffer();
    const text = new TextDecoder().decode(buf);
    seen.push({
      method: req.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers: req.headers,
      text,
      bytes: buf.byteLength,
    });
    const k = `${req.method} ${url.pathname}`;
    if (k === "POST /token") {
      const f = new URLSearchParams(text);
      if (f.get("grant_type") === "refresh_token") {
        if (state.invalidGrant) {
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        }
        state.refreshCount++;
        if (state.refreshDelayMs) {
          await new Promise((r) => setTimeout(r, state.refreshDelayMs));
        }
        return Response.json({
          access_token: `refreshed-${state.refreshCount}`,
          expires_in: 3600,
        });
      }
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(f.get("code_verifier") ?? ""),
      );
      if (f.get("code") !== "the-code" || b64url(digest) !== state.challenge) {
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      }
      return Response.json({
        access_token: "first",
        refresh_token: "r1",
        expires_in: 3600,
        scope: "yt",
        token_type: "Bearer",
      });
    }
    const auth = req.headers.get("authorization");
    if (!auth?.startsWith("Bearer ")) {
      return new Response("no auth", { status: 401 });
    }
    if (k === "POST /upload/youtube/v3/videos" && state.initFailures > 0) {
      state.initFailures--;
      return new Response("busy", { status: 503 });
    }
    if (k === "POST /upload/youtube/v3/videos") {
      total = Number(req.headers.get("x-upload-content-length"));
      uploaded = 0;
      return new Response(null, {
        status: 200,
        headers: { Location: `${url.origin}/session/1` },
      });
    }
    if (k === "PUT /session/1") {
      if (state.sessionGate) await state.sessionGate;
      uploaded += buf.byteLength;
      if (uploaded < total) {
        return new Response(null, {
          status: 308,
          headers: { Range: `bytes=0-${uploaded - 1}` },
        });
      }
      const meta = JSON.parse(
        seen.find((s) => s.path === "/upload/youtube/v3/videos")!.text,
      );
      return Response.json({
        id: "VID1",
        status: { ...meta.status, uploadStatus: "uploaded" },
      }, { status: 201 });
    }
    if (k === "POST /upload/youtube/v3/thumbnails/set") {
      return Response.json({ items: [] });
    }
    if (k === "POST /youtube/v3/playlistItems") {
      return Response.json({ id: "pi" });
    }
    if (k === "GET /youtube/v3/videos") {
      const ids = (url.searchParams.get("id") ?? "").split(",");
      return Response.json({
        items: ids.map((id) => ({
          id,
          snippet: {
            title: `T ${id}`,
            description: "old",
            tags: ["a"],
            categoryId: "10",
            publishedAt: "2026-12-01T00:00:00Z",
          },
          status: state.videoStatus,
          statistics: { viewCount: "7" },
        })),
      });
    }
    if (k === "PUT /youtube/v3/videos") {
      const b = JSON.parse(text);
      return Response.json({ id: b.id, snippet: b.snippet, status: b.status });
    }
    if (k === "GET /youtube/v3/channels") {
      return Response.json({
        items: [{
          id: "UC1",
          snippet: { title: "Kênh" },
          contentDetails: { relatedPlaylists: { uploads: "UU1" } },
        }],
      });
    }
    if (k === "GET /youtube/v3/playlistItems") {
      return Response.json({
        nextPageToken: "NEXT",
        items: [{ contentDetails: { videoId: "A" } }, {
          contentDetails: { videoId: "B" },
        }],
      });
    }
    return Response.json({
      error: { message: "unknown", errors: [{ reason: "notFound" }] },
    }, { status: 404 });
  });
  const origin = `http://127.0.0.1:${(server.addr as Deno.NetAddr).port}`;
  return { seen, state, origin, close: () => server.shutdown() };
}

async function setupDir(origin: string, token?: Record<string, unknown>) {
  const dir = await Deno.makeTempDir();
  await Deno.writeTextFile(
    `${dir}/client_secret.json`,
    JSON.stringify({
      installed: {
        client_id: "cid",
        client_secret: "csec",
        auth_uri: `${origin}/auth`,
        token_uri: `${origin}/token`,
      },
    }),
  );
  if (token) {
    await Deno.writeTextFile(
      `${dir}/youtube-token.json`,
      JSON.stringify(token),
    );
  }
  return dir;
}

const VALID = {
  access_token: "valid",
  refresh_token: "r1",
  expiry_date: Date.now() + 3_600_000,
};
const EXPIRED = {
  access_token: "old",
  refresh_token: "r1",
  expiry_date: Date.now() - 1000,
};

async function withYt(
  token: Record<string, unknown> | undefined,
  fn: (
    yt: YouTubeService,
    g: ReturnType<typeof fakeGoogle>,
    dir: string,
  ) => Promise<void>,
  browser?: BrowserOpener,
) {
  const g = fakeGoogle();
  const dir = await setupDir(g.origin, token);
  const yt = new YouTubeService({
    dir,
    apiBase: g.origin,
    browser,
    chunkSize: 256 * 1024,
    sleep: () => Promise.resolve(),
  });
  try {
    await fn(yt, g, dir);
  } finally {
    await g.close();
    await Deno.remove(dir, { recursive: true });
  }
}

Deno.test("client secret: Desktop JSON parsed, Web client rejected", () => {
  assertEquals(
    parseClientSecret('{"installed":{"client_id":"x"}}').tokenUri,
    "https://oauth2.googleapis.com/token",
  );
  try {
    parseClientSecret('{"web":{"client_id":"x"}}');
    throw new Error("should throw");
  } catch (e) {
    assertStringIncludes((e as Error).message, "Desktop app");
  }
});

Deno.test("access token: valid token used as is, expired one refreshed and saved", async () => {
  await withYt(VALID, async (yt) => {
    assertEquals(await yt.accessToken(), "valid");
  });
  await withYt(EXPIRED, async (yt, g, dir) => {
    assertEquals(await yt.accessToken(), "refreshed-1");
    const saved = JSON.parse(
      await Deno.readTextFile(`${dir}/youtube-token.json`),
    );
    assertEquals(saved.refresh_token, "r1", "refresh token kept");
    const form = new URLSearchParams(g.seen[0].text);
    assertEquals(form.get("grant_type"), "refresh_token");
    assertEquals(form.get("client_secret"), "csec");
  });
});

Deno.test("access token: invalid_grant explains re-auth and the 7-day Testing limit", async () => {
  await withYt(EXPIRED, async (yt, g) => {
    g.state.invalidGrant = true;
    const e = await assertRejects(() => yt.accessToken());
    assertStringIncludes((e as Error).message, "youtube_auth");
    assertStringIncludes((e as Error).message, "7 days");
  });
});

Deno.test("auth: loopback + PKCE flow completes and closes the consent tab", async () => {
  const closed: string[] = [];
  let g!: ReturnType<typeof fakeGoogle>;
  const browser: BrowserOpener = {
    open(url) {
      const u = new URL(url);
      assertEquals(u.searchParams.get("code_challenge_method"), "S256");
      assertEquals(u.searchParams.get("response_type"), "code");
      assertStringIncludes(u.searchParams.get("scope")!, "youtube.upload");
      const redirect = u.searchParams.get("redirect_uri")!;
      assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(redirect), redirect);
      g.state.challenge = u.searchParams.get("code_challenge")!;
      // The user approves a moment later.
      setTimeout(() => {
        fetch(`${redirect}/?code=the-code&state=${u.searchParams.get("state")}`)
          .then((r) => r.text());
      }, 20);
      return Promise.resolve("consent-tab");
    },
    close(id) {
      closed.push(id);
      return Promise.resolve();
    },
  };
  await withYt(undefined, async (yt, gg, dir) => {
    g = gg;
    const r = await yt.auth(5000);
    assertEquals(r.state, "done");
    const saved = JSON.parse(
      await Deno.readTextFile(`${dir}/youtube-token.json`),
    );
    assertEquals(saved.refresh_token, "r1");
    assertEquals(closed, ["consent-tab"]);
    assertEquals((await yt.status()).connected, true);
  }, browser);
});

Deno.test("auth: pending when the user has not approved yet, then done on next call", async () => {
  let authUrl = "";
  await withYt(undefined, async (yt, g) => {
    const first = await yt.auth(30);
    assertEquals(first.state, "pending");
    assertEquals(first.opened, false);
    authUrl = first.url!;
    const u = new URL(authUrl);
    g.state.challenge = u.searchParams.get("code_challenge")!;
    await fetch(
      `${u.searchParams.get("redirect_uri")}/?code=the-code&state=${
        u.searchParams.get("state")
      }`,
    ).then((r) => r.text());
    const second = await yt.auth(5000);
    assertEquals(second.state, "done");
  }, {
    open: () => Promise.reject(new Error("Trome not running")),
    close: () => Promise.resolve(),
  });
});

Deno.test("auth: wrong state is refused; missing client_secret explains setup", async () => {
  await withYt(undefined, async (yt) => {
    const first = await yt.auth(10);
    const u = new URL(first.url!);
    const res = await fetch(
      `${u.searchParams.get("redirect_uri")}/?code=x&state=evil`,
    );
    assertEquals(res.status, 400);
    await res.text();
    assertEquals((await yt.auth(10)).state, "pending");
    assertEquals((await yt.auth(0, true)).state, "pending"); // restart: fresh listener
    await yt.dispose();
  });
  const yt = new YouTubeService({ dir: await Deno.makeTempDir() });
  const e = await assertRejects(() => yt.auth(10));
  assertStringIncludes((e as Error).message, "Desktop app");
});

Deno.test("upload: resumable session, metadata, thumbnail, playlist, progress", async () => {
  await withYt(VALID, async (yt, g, dir) => {
    const video = `${dir}/clip.mp4`;
    await Deno.writeFile(video, new Uint8Array(600 * 1024).fill(7));
    const thumb = `${dir}/t.png`;
    await Deno.writeFile(thumb, new Uint8Array([137, 80, 78, 71]));
    const progress: number[] = [];
    const res = await yt.upload({
      path: video,
      title: "Xin chào",
      tags: ["vlog"],
      publishAt: "2027-01-05T09:00:00+07:00",
      thumbnailPath: thumb,
      playlistId: "PL1",
      notifySubscribers: false,
    }, (s) => {
      progress.push(s);
    });
    assertEquals(res.videoId, "VID1");
    assertEquals(res.privacyStatus, "private");
    assertEquals(res.warnings, undefined);
    const init = g.seen.find((s) => s.path === "/upload/youtube/v3/videos")!;
    assertEquals(init.query, {
      uploadType: "resumable",
      part: "snippet,status",
      notifySubscribers: "false",
    });
    assertEquals(
      init.headers.get("x-upload-content-length"),
      String(600 * 1024),
    );
    assertEquals(init.headers.get("x-upload-content-type"), "video/mp4");
    const meta = JSON.parse(init.text);
    assertEquals(meta.snippet.categoryId, "22");
    assertEquals(meta.status.privacyStatus, "private");
    assertEquals(meta.status.selfDeclaredMadeForKids, false);
    assertEquals(meta.status.publishAt, "2027-01-05T09:00:00+07:00");
    const puts = g.seen.filter((s) => s.path === "/session/1");
    assertEquals(puts.map((p) => p.bytes), [262144, 262144, 90112]);
    assertEquals(progress.at(-1), 600 * 1024);
    const th = g.seen.find((s) =>
      s.path === "/upload/youtube/v3/thumbnails/set"
    )!;
    assertEquals(th.query, { videoId: "VID1", uploadType: "media" });
    assertEquals(th.headers.get("content-type"), "image/png");
    const pl = g.seen.find((s) => s.path === "/youtube/v3/playlistItems")!;
    assertEquals(JSON.parse(pl.text).snippet, {
      playlistId: "PL1",
      resourceId: { kind: "youtube#video", videoId: "VID1" },
    });
  });
});

Deno.test("upload: validation before any network call", async () => {
  await withYt(VALID, async (yt, g) => {
    await assertRejects(
      () => yt.upload({ path: "x.mp4", title: "a".repeat(101) }),
      Error,
      "100",
    );
    await assertRejects(
      () =>
        yt.upload({
          path: "x.mp4",
          title: "ok",
          publishAt: "2027-01-05T09:00:00Z",
          privacyStatus: "public",
        }),
      Error,
      "private",
    );
    await assertRejects(
      () => yt.upload({ path: "x.mp4", title: "a <b>" }),
      Error,
      "<",
    );
    await assertRejects(
      () => yt.upload({ path: "nope.mp4", title: "ok" }),
      Error,
      "not found",
    );
    assertEquals(g.seen.length, 0);
  });
});

Deno.test("update: merges with current snippet/status, keeps embeddable", async () => {
  await withYt(VALID, async (yt, g) => {
    const r = await yt.update({
      videoId: "V9",
      title: "New",
      privacyStatus: "unlisted",
    });
    assertEquals(r.title, "New");
    const put = g.seen.find((s) =>
      s.method === "PUT" && s.path === "/youtube/v3/videos"
    )!;
    assertEquals(put.query, { part: "snippet,status" });
    const b = JSON.parse(put.text);
    assertEquals(b.snippet, {
      title: "New",
      description: "old",
      tags: ["a"],
      categoryId: "10",
    });
    assertEquals(b.status, {
      privacyStatus: "unlisted",
      embeddable: true,
      license: "youtube",
      publicStatsViewable: true,
      selfDeclaredMadeForKids: false,
    });
    assertStringIncludes(String(r.notes), "containsSyntheticMedia");
  });
});

Deno.test("update: snippet-only change sends only the snippet part", async () => {
  await withYt(VALID, async (yt, g) => {
    await yt.update({ videoId: "V9", description: "mới" });
    const put = g.seen.find((s) => s.method === "PUT")!;
    assertEquals(put.query, { part: "snippet" });
    assertEquals(JSON.parse(put.text).status, undefined);
  });
});

Deno.test("update: status change keeps containsSyntheticMedia when passed", async () => {
  await withYt(VALID, async (yt, g) => {
    const r = await yt.update({
      videoId: "V9",
      madeForKids: false,
      containsSyntheticMedia: true,
    });
    const put = g.seen.find((s) => s.method === "PUT")!;
    assertEquals(put.query, { part: "status" });
    assertEquals(JSON.parse(put.text).status.containsSyntheticMedia, true);
    assertEquals(r.notes, undefined);
    await assertRejects(() => yt.update({ videoId: "V9" }), Error, "Nothing");
  });
});

Deno.test("token: concurrent callers share one refresh; file written atomically", async () => {
  await withYt(EXPIRED, async (yt, g, dir) => {
    g.state.refreshDelayMs = 30;
    const tokens = await Promise.all([
      yt.accessToken(),
      yt.accessToken(),
      yt.accessToken(),
    ]);
    assertEquals(tokens, ["refreshed-1", "refreshed-1", "refreshed-1"]);
    assertEquals(g.state.refreshCount, 1);
    const files = [...Deno.readDirSync(dir)].map((e) => e.name).sort();
    assertEquals(files, ["client_secret.json", "youtube-token.json"]);
  });
});

Deno.test("upload: 5xx at session start retries without forcing a token refresh", async () => {
  await withYt(VALID, async (yt, g, dir) => {
    g.state.initFailures = 2;
    const video = `${dir}/c.mp4`;
    await Deno.writeFile(video, new Uint8Array(1000));
    const r = await yt.upload({ path: video, title: "t" });
    assertEquals(r.videoId, "VID1");
    assertEquals(g.state.refreshCount, 0);
  });
});

Deno.test("auth: consent listener closes itself after the timeout", async () => {
  const g = fakeGoogle();
  const dir = await setupDir(g.origin);
  const yt = new YouTubeService({ dir, apiBase: g.origin, authTimeoutMs: 30 });
  try {
    const first = await yt.auth(0);
    assertEquals(first.state, "pending");
    const r = await yt.auth(1000);
    assertEquals(r.state, "failed");
    assertStringIncludes(r.error!, "10 minutes");
    const redirect = new URL(first.url!).searchParams.get("redirect_uri")!;
    await assertRejects(() => fetch(redirect));
  } finally {
    await g.close();
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("youtube_upload runs as a job: returns jobId, then youtube_upload_status finishes it", async () => {
  const g = fakeGoogle();
  let open!: () => void;
  g.state.sessionGate = new Promise((r) => (open = r));
  const dir = await setupDir(g.origin, VALID);
  const video = `${dir}/v.mp4`;
  await Deno.writeFile(video, new Uint8Array(300 * 1024));
  const h = await harness(undefined, {
    youtube: { dir, apiBase: g.origin, chunkSize: 256 * 1024 },
  });
  try {
    const first = await h.client.callTool({
      name: "youtube_upload",
      arguments: { path: video, title: "t", waitSeconds: 0 },
    }) as { content: Array<{ text: string }> };
    const run = JSON.parse(first.content[0].text);
    assertEquals(run.state, "running");
    assert(String(run.jobId).startsWith("up-"));
    const list = await h.client.callTool({
      name: "youtube_upload_status",
      arguments: {},
    }) as {
      content: Array<{ text: string }>;
    };
    assertStringIncludes(list.content[0].text, run.jobId);
    open();
    const done = await h.client.callTool({
      name: "youtube_upload_status",
      arguments: { jobId: run.jobId, waitSeconds: 10 },
    }) as { content: Array<{ text: string }> };
    const out = JSON.parse(done.content[0].text);
    assertEquals(out.state, "done");
    assertEquals(out.videoId, "VID1");
    const missing = await h.client.callTool({
      name: "youtube_upload",
      arguments: { path: `${dir}/none.mp4`, title: "t" },
    }) as { isError?: boolean; content: Array<{ text: string }> };
    assertEquals(missing.isError, true);
    assertStringIncludes(missing.content[0].text, "not found");
  } finally {
    await h.close();
    await g.close();
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("list: channel → uploads playlist → videos", async () => {
  await withYt(VALID, async (yt) => {
    const r = await yt.listMine(2) as {
      channel: unknown;
      videos: Array<Record<string, unknown>>;
      nextPageToken: string;
    };
    assertEquals(r.channel, { id: "UC1", title: "Kênh" });
    assertEquals(r.videos.map((v) => v.id), ["A", "B"]);
    assertEquals(r.videos[0].views, "7");
    assertEquals(r.nextPageToken, "NEXT");
  });
});

Deno.test("API errors carry reason and hint", async () => {
  const { describeApiError } = await import("../youtube/service.ts");
  const m = describeApiError(
    403,
    JSON.stringify({
      error: { message: "quota", errors: [{ reason: "quotaExceeded" }] },
    }),
  );
  assertStringIncludes(m, "quotaExceeded");
  assertStringIncludes(m, "Pacific");
});

Deno.test("youtube_upload tool streams MCP progress notifications", async () => {
  const g = fakeGoogle();
  const dir = await setupDir(g.origin, VALID);
  const video = `${dir}/v.webm`;
  await Deno.writeFile(video, new Uint8Array(300 * 1024));
  const h = await harness(undefined, {
    youtube: { dir, apiBase: g.origin, chunkSize: 256 * 1024 },
  });
  try {
    const notes: number[] = [];
    const res = await h.client.callTool(
      {
        name: "youtube_upload",
        arguments: { path: video, title: "t", privacyStatus: "unlisted" },
      },
      undefined,
      { onprogress: (p: { progress: number }) => notes.push(p.progress) },
    ) as { content: Array<{ text: string }>; isError?: boolean };
    assert(!res.isError, res.content[0].text);
    assertStringIncludes(res.content[0].text, '"videoId":"VID1"');
    assert(notes.length >= 2, `progress notes: ${notes}`);
    assertEquals(notes.at(-1), 300 * 1024);
    const init = g.seen.find((s) => s.path === "/upload/youtube/v3/videos")!;
    assertEquals(init.headers.get("x-upload-content-type"), "video/webm");
    assertEquals(JSON.parse(init.text).status.privacyStatus, "unlisted");
  } finally {
    await h.close();
    await g.close();
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("youtube_auth opens the consent page in the user's window via the OS API", async () => {
  const g = fakeGoogle();
  const dir = await setupDir(g.origin);
  const h = await harness(undefined, { youtube: { dir, apiBase: g.origin } });
  try {
    const res = await h.client.callTool({
      name: "youtube_auth",
      arguments: { waitSeconds: 0 },
    }) as { content: Array<{ text: string }> };
    const out = JSON.parse(res.content[0].text);
    assertEquals(out.state, "pending");
    assertEquals(out.openedInTrome, true);
    const open = h.fake.requests.find((r) => r.path === "/tabs/instances")!;
    const body = open.body as Record<string, unknown>;
    assertEquals(body.windowId, "user");
    assertEquals(body.focus, true);
    assert(String(body.url).startsWith(`${g.origin}/auth?`));
    await h.client.callTool({
      name: "youtube_auth",
      arguments: { waitSeconds: 0, restart: true, action: "connect" },
    });
  } finally {
    await h.close();
    await g.close();
    await Deno.remove(dir, { recursive: true });
  }
});
