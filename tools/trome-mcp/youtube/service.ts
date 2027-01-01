/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// YouTube Data API v3 over fetch: auth, upload, update, list.
// Facts below come from the official docs, read 2027-01-01:
// - videos.insert https://developers.google.com/youtube/v3/docs/videos/insert
//   media upload to /upload/youtube/v3/videos, max 256 GiB, video/* or
//   application/octet-stream. Quota: own bucket, 1 unit per call, default
//   100 uploads/day per project (https://developers.google.com/youtube/v3/determine_quota_cost).
// - videos.update = 50 units, thumbnails.set = 50, playlistItems.insert = 50,
//   channels/playlistItems/videos.list = 1 each, out of 10,000 units/day.
// - Unverified API projects: the 28 Jul 2020 rule that forced their uploads
//   to private was lifted on 2 Nov 2026 ("Videos uploaded from unverified API
//   projects are not restricted to private viewing mode",
//   https://developers.google.com/youtube/v3/docs/videos#status.privacyStatus,
//   revision history 2026-11-02).
// - status.publishAt only for private, never-published videos; on update
//   privacyStatus must also be "private" (docs/videos#status.publishAt).
// - snippet.title ≤ 100 chars, description ≤ 5000, no "<" or ">".
// - status.embeddable resets to false when an update sends `status` without
//   it, so updates merge with the current values.
// - thumbnails.set https://developers.google.com/youtube/v3/docs/thumbnails/set
//   image/jpeg|png, ≤ 50 MiB (2 MiB for the Movies category).

import {
  buildAuthUrl,
  type ClientSecret,
  exchangeCode,
  listenLoopback,
  type LoopbackListener,
  parseClientSecret,
  pkcePair,
  refreshToken,
  type StoredToken,
} from "./oauth.ts";
import { fileSource, resumableUpload } from "./resumable.ts";

export interface BrowserOpener {
  /** Open a URL for the user to interact with; returns an id to close later, or null. */
  open(url: string): Promise<string | null>;
  close(id: string): Promise<void>;
}

export interface YouTubeServiceOptions {
  /** Folder with client_secret.json and youtube-token.json (default ~/.trome). */
  dir?: string;
  fetch?: typeof fetch;
  /** Default https://www.googleapis.com (tests point it at a fake). */
  apiBase?: string;
  browser?: BrowserOpener;
  chunkSize?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface UploadArgs {
  path: string;
  title: string;
  description?: string;
  tags?: string[];
  categoryId?: string;
  privacyStatus?: "public" | "unlisted" | "private";
  publishAt?: string;
  madeForKids?: boolean;
  notifySubscribers?: boolean;
  defaultLanguage?: string;
  embeddable?: boolean;
  license?: "youtube" | "creativeCommon";
  containsSyntheticMedia?: boolean;
  thumbnailPath?: string;
  playlistId?: string;
}

export interface UpdateArgs {
  videoId: string;
  title?: string;
  description?: string;
  tags?: string[];
  categoryId?: string;
  privacyStatus?: "public" | "unlisted" | "private";
  publishAt?: string;
  madeForKids?: boolean;
  embeddable?: boolean;
  defaultLanguage?: string;
  thumbnailPath?: string;
  playlistId?: string;
}

export type Progress = (sent: number, total: number) => void | Promise<void>;

const VIDEO_TYPES: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  wmv: "video/x-ms-wmv",
  flv: "video/x-flv",
  "3gp": "video/3gpp",
  mpg: "video/mpeg",
  mpeg: "video/mpeg",
};

export function videoMime(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return VIDEO_TYPES[ext] ?? "application/octet-stream";
}

function imageMime(path: string): string {
  return /\.png$/i.test(path) ? "image/png" : "image/jpeg";
}

function defaultDir(): string {
  const home = Deno.env.get("USERPROFILE") ?? Deno.env.get("HOME") ?? ".";
  const sep = home.includes("\\") ? "\\" : "/";
  return `${home}${sep}.trome`;
}

/** Validate snippet/status text against the documented limits. */
export function validateMetadata(a: {
  title?: string;
  description?: string;
  privacyStatus?: string;
  publishAt?: string;
}): void {
  if (a.title !== undefined) {
    if (!a.title.trim()) throw new Error("title is empty.");
    if (a.title.length > 100) {
      throw new Error(`title is ${a.title.length} chars; YouTube allows 100.`);
    }
    if (/[<>]/.test(a.title)) {
      throw new Error('title may not contain "<" or ">".');
    }
  }
  if (a.description !== undefined) {
    if (a.description.length > 5000) {
      throw new Error(
        `description is ${a.description.length} chars; YouTube allows 5000.`,
      );
    }
    if (/[<>]/.test(a.description)) {
      throw new Error('description may not contain "<" or ">".');
    }
  }
  if (a.publishAt !== undefined) {
    if (Number.isNaN(Date.parse(a.publishAt))) {
      throw new Error(
        "publishAt must be an ISO 8601 date-time, e.g. 2027-01-05T09:00:00+07:00.",
      );
    }
    if (a.privacyStatus && a.privacyStatus !== "private") {
      throw new Error(
        'publishAt requires privacyStatus "private" (YouTube makes it public at that time).',
      );
    }
  }
}

interface PendingAuth {
  url: string;
  listener: LoopbackListener;
  openedId: string | null;
  result: Promise<void>;
  state: "pending" | "done" | "failed";
  error?: string;
}

export class YouTubeService {
  readonly #o: YouTubeServiceOptions;
  readonly #fetch: typeof fetch;
  readonly #apiBase: string;
  readonly #dir: string;
  #pending: PendingAuth | null = null;

  constructor(o: YouTubeServiceOptions = {}) {
    this.#o = o;
    this.#fetch = o.fetch ?? fetch;
    this.#apiBase = (o.apiBase ?? "https://www.googleapis.com").replace(
      /\/$/,
      "",
    );
    this.#dir = o.dir ?? defaultDir();
  }

  #now(): number {
    return this.#o.now?.() ?? Date.now();
  }

  #path(name: string): string {
    const sep = this.#dir.includes("\\") ? "\\" : "/";
    return `${this.#dir}${sep}${name}`;
  }

  get secretPath(): string {
    return this.#path("client_secret.json");
  }

  get tokenPath(): string {
    return this.#path("youtube-token.json");
  }

  async #secret(): Promise<ClientSecret> {
    let raw: string;
    try {
      raw = await Deno.readTextFile(this.secretPath);
    } catch {
      throw new Error(
        `Missing ${this.secretPath}. Create a Google Cloud OAuth client of type "Desktop app", enable "YouTube Data API v3", download the JSON and save it there (see tools/trome-mcp/README.md).`,
      );
    }
    return parseClientSecret(raw);
  }

  async #readToken(): Promise<StoredToken | null> {
    try {
      return JSON.parse(await Deno.readTextFile(this.tokenPath)) as StoredToken;
    } catch {
      return null;
    }
  }

  async #writeToken(t: StoredToken): Promise<void> {
    await Deno.mkdir(this.#dir, { recursive: true });
    await Deno.writeTextFile(this.tokenPath, JSON.stringify(t, null, 2));
  }

  /** Valid access token, refreshed when it expires within 60 s or on `force`. */
  async accessToken(force = false): Promise<string> {
    const t = await this.#readToken();
    if (!t) {
      throw new Error("YouTube is not connected yet. Call youtube_auth first.");
    }
    if (!force && t.expiry_date - 60_000 > this.#now()) return t.access_token;
    const fresh = await refreshToken(
      this.#fetch,
      await this.#secret(),
      t,
      this.#now(),
    );
    await this.#writeToken(fresh);
    return fresh.access_token;
  }

  // -- Auth -------------------------------------------------------------------

  /**
   * Start (or continue) the consent flow and wait up to `waitMs` for the user.
   * Returns the state and the URL (to show the user if no tab could be opened).
   */
  async auth(waitMs: number, restart = false): Promise<{
    state: "done" | "pending" | "failed";
    url?: string;
    opened?: boolean;
    error?: string;
  }> {
    if (restart && this.#pending) {
      await this.#pending.listener.close().catch(() => {});
      this.#pending = null;
    }
    if (!this.#pending || this.#pending.state !== "pending") {
      const secret = await this.#secret();
      const { verifier, challenge } = await pkcePair();
      const stateParam = crypto.randomUUID();
      const listener = listenLoopback(stateParam);
      const url = buildAuthUrl(
        secret,
        listener.redirectUri,
        challenge,
        stateParam,
      );
      let openedId: string | null = null;
      try {
        openedId = (await this.#o.browser?.open(url)) ?? null;
      } catch {
        openedId = null;
      }
      const pending: PendingAuth = {
        url,
        listener,
        openedId,
        state: "pending",
        result: Promise.resolve(),
      };
      pending.result = (async () => {
        try {
          const code = await listener.code;
          const token = await exchangeCode(
            this.#fetch,
            secret,
            code,
            verifier,
            listener.redirectUri,
            this.#now(),
          );
          await this.#writeToken(token);
          pending.state = "done";
        } catch (e) {
          pending.state = "failed";
          pending.error = (e as Error).message;
        } finally {
          await listener.close().catch(() => {});
          if (pending.openedId) {
            await this.#o.browser?.close(pending.openedId).catch(() => {});
          }
        }
      })();
      this.#pending = pending;
    }
    const p = this.#pending;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      p.result,
      new Promise((r) => (timer = setTimeout(r, waitMs))),
    ]);
    clearTimeout(timer);
    if (p.state === "pending") {
      return { state: "pending", url: p.url, opened: p.openedId !== null };
    }
    this.#pending = null;
    return p.state === "done"
      ? { state: "done" }
      : { state: "failed", error: p.error };
  }

  /** Stop a pending consent flow (closes its loopback listener). */
  async dispose(): Promise<void> {
    const p = this.#pending;
    this.#pending = null;
    if (!p) return;
    await p.listener.close().catch(() => {});
    await p.result;
  }

  async status(): Promise<
    { connected: boolean; hasClientSecret: boolean; expiresAt?: string }
  > {
    const hasClientSecret = await Deno.stat(this.secretPath).then(
      () => true,
      () => false,
    );
    const t = await this.#readToken();
    return {
      connected: !!t?.refresh_token || (!!t && t.expiry_date > this.#now()),
      hasClientSecret,
      expiresAt: t ? new Date(t.expiry_date).toISOString() : undefined,
    };
  }

  async disconnect(): Promise<void> {
    await Deno.remove(this.tokenPath).catch(() => {});
  }

  // -- API helper ---------------------------------------------------------------

  async #api<T>(
    method: "GET" | "POST" | "PUT",
    path: string,
    opts: {
      query?: Record<string, string | number | boolean | undefined>;
      json?: unknown;
      bytes?: Uint8Array<ArrayBuffer>;
      contentType?: string;
    } = {},
  ): Promise<T> {
    const url = new URL(this.#apiBase + path);
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
    for (let attempt = 0;; attempt++) {
      const token = await this.accessToken(attempt > 0);
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
      };
      let body: BodyInit | undefined;
      if (opts.json !== undefined) {
        headers["Content-Type"] = "application/json; charset=UTF-8";
        body = JSON.stringify(opts.json);
      } else if (opts.bytes) {
        headers["Content-Type"] = opts.contentType ??
          "application/octet-stream";
        body = opts.bytes;
      }
      const res = await this.#fetch(url, { method, headers, body });
      if (res.status === 401 && attempt === 0) {
        await res.body?.cancel();
        continue;
      }
      const text = await res.text();
      if (!res.ok) throw new Error(describeApiError(res.status, text));
      return (text ? JSON.parse(text) : {}) as T;
    }
  }

  // -- Upload -------------------------------------------------------------------

  async upload(
    a: UploadArgs,
    onProgress?: Progress,
  ): Promise<Record<string, unknown>> {
    const privacyStatus = a.publishAt
      ? "private"
      : a.privacyStatus ?? "private";
    validateMetadata(a);
    const src = await fileSource(a.path).catch(() => {
      throw new Error(`Video file not found: ${a.path}`);
    });
    const contentType = videoMime(a.path);
    const resource = {
      snippet: {
        title: a.title,
        description: a.description ?? "",
        tags: a.tags,
        categoryId: a.categoryId ?? "22",
        defaultLanguage: a.defaultLanguage,
      },
      status: {
        privacyStatus,
        publishAt: a.publishAt,
        selfDeclaredMadeForKids: a.madeForKids ?? false,
        embeddable: a.embeddable,
        license: a.license,
        containsSyntheticMedia: a.containsSyntheticMedia,
      },
    };
    const start = async (): Promise<string> => {
      const url = new URL(`${this.#apiBase}/upload/youtube/v3/videos`);
      url.searchParams.set("uploadType", "resumable");
      url.searchParams.set("part", "snippet,status");
      if (a.notifySubscribers === false) {
        url.searchParams.set("notifySubscribers", "false");
      }
      for (let attempt = 0; attempt < 5; attempt++) {
        const token = await this.accessToken(attempt > 0);
        const res = await this.#fetch(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Length": String(src.size),
            "X-Upload-Content-Type": contentType,
          },
          body: JSON.stringify(resource),
        });
        const location = res.headers.get("Location");
        const text = await res.text();
        if (res.ok && location) return location;
        if (res.status === 401 && attempt === 0) continue;
        if ([500, 502, 503, 504].includes(res.status)) {
          await (this.#o.sleep ??
            ((ms) => new Promise((r) => setTimeout(r, ms))))(
              1000 * 2 ** attempt,
            );
          continue;
        }
        throw new Error(describeApiError(res.status, text));
      }
      throw new Error("Could not start the upload session (server errors).");
    };

    let video: { id?: string; status?: Record<string, unknown> };
    try {
      video = (await resumableUpload({
        start,
        source: src,
        contentType,
        getToken: (force) => this.accessToken(force),
        fetch: this.#fetch,
        chunkSize: this.#o.chunkSize,
        sleep: this.#o.sleep,
        onProgress,
      })) as typeof video;
    } finally {
      src.close();
    }
    const videoId = video.id;
    if (!videoId) {
      throw new Error("Upload finished but YouTube returned no video id.");
    }
    const warnings: string[] = [];
    if (a.thumbnailPath) {
      await this.setThumbnail(videoId, a.thumbnailPath).catch((e) =>
        warnings.push(`thumbnail: ${(e as Error).message}`)
      );
    }
    if (a.playlistId) {
      await this.addToPlaylist(videoId, a.playlistId).catch((e) =>
        warnings.push(`playlist: ${(e as Error).message}`)
      );
    }
    return {
      videoId,
      url: `https://youtu.be/${videoId}`,
      studioUrl: `https://studio.youtube.com/video/${videoId}/edit`,
      privacyStatus: video.status?.privacyStatus ?? privacyStatus,
      publishAt: video.status?.publishAt ?? a.publishAt,
      uploadStatus: video.status?.uploadStatus,
      warnings: warnings.length ? warnings : undefined,
      note:
        "YouTube processes the video for a while after upload; check with youtube_list_my_videos.",
    };
  }

  async setThumbnail(videoId: string, path: string): Promise<void> {
    const bytes = await Deno.readFile(path).catch(() => {
      throw new Error(`Thumbnail not found: ${path}`);
    });
    await this.#api("POST", "/upload/youtube/v3/thumbnails/set", {
      query: { videoId, uploadType: "media" },
      bytes,
      contentType: imageMime(path),
    });
  }

  async addToPlaylist(videoId: string, playlistId: string): Promise<void> {
    await this.#api("POST", "/youtube/v3/playlistItems", {
      query: { part: "snippet" },
      json: {
        snippet: { playlistId, resourceId: { kind: "youtube#video", videoId } },
      },
    });
  }

  // -- Update -------------------------------------------------------------------

  async update(a: UpdateArgs): Promise<Record<string, unknown>> {
    validateMetadata(a);
    const list = await this.#api<
      {
        items?: Array<
          { snippet: Record<string, unknown>; status: Record<string, unknown> }
        >;
      }
    >(
      "GET",
      "/youtube/v3/videos",
      { query: { part: "snippet,status", id: a.videoId } },
    );
    const cur = list.items?.[0];
    if (!cur) {
      throw new Error(
        `Video ${a.videoId} not found on the authorized channel.`,
      );
    }
    const s = cur.snippet;
    const snippet = stripUndefined({
      title: a.title ?? s.title,
      description: a.description ?? s.description,
      tags: a.tags ?? s.tags,
      categoryId: a.categoryId ?? s.categoryId,
      defaultLanguage: a.defaultLanguage ?? s.defaultLanguage,
      defaultAudioLanguage: s.defaultAudioLanguage,
    });
    const st = cur.status;
    const privacyStatus = a.publishAt
      ? "private"
      : a.privacyStatus ?? st.privacyStatus;
    const status = stripUndefined({
      privacyStatus,
      // Keep an existing schedule only while the video stays private.
      publishAt: a.publishAt ??
        (privacyStatus === "private" ? st.publishAt : undefined),
      embeddable: a.embeddable ?? st.embeddable,
      license: st.license,
      publicStatsViewable: st.publicStatsViewable,
      selfDeclaredMadeForKids: a.madeForKids ?? st.selfDeclaredMadeForKids ??
        st.madeForKids,
    });
    const updated = await this.#api<
      {
        id: string;
        snippet?: Record<string, unknown>;
        status?: Record<string, unknown>;
      }
    >(
      "PUT",
      "/youtube/v3/videos",
      {
        query: { part: "snippet,status" },
        json: { id: a.videoId, snippet, status },
      },
    );
    const warnings: string[] = [];
    if (a.thumbnailPath) {
      await this.setThumbnail(a.videoId, a.thumbnailPath).catch((e) =>
        warnings.push(`thumbnail: ${(e as Error).message}`)
      );
    }
    if (a.playlistId) {
      await this.addToPlaylist(a.videoId, a.playlistId).catch((e) =>
        warnings.push(`playlist: ${(e as Error).message}`)
      );
    }
    return {
      videoId: updated.id,
      title: updated.snippet?.title,
      privacyStatus: updated.status?.privacyStatus,
      publishAt: updated.status?.publishAt,
      warnings: warnings.length ? warnings : undefined,
    };
  }

  // -- List -------------------------------------------------------------------

  async listMine(
    maxResults = 20,
    pageToken?: string,
  ): Promise<Record<string, unknown>> {
    const ch = await this.#api<
      {
        items?: Array<
          {
            id: string;
            snippet?: { title?: string };
            contentDetails?: { relatedPlaylists?: { uploads?: string } };
          }
        >;
      }
    >(
      "GET",
      "/youtube/v3/channels",
      { query: { part: "snippet,contentDetails", mine: true } },
    );
    const channel = ch.items?.[0];
    const uploads = channel?.contentDetails?.relatedPlaylists?.uploads;
    if (!channel || !uploads) {
      throw new Error("The authorized Google account has no YouTube channel.");
    }
    const items = await this.#api<
      {
        nextPageToken?: string;
        items?: Array<{ contentDetails: { videoId: string } }>;
      }
    >(
      "GET",
      "/youtube/v3/playlistItems",
      {
        query: {
          part: "contentDetails",
          playlistId: uploads,
          maxResults,
          pageToken,
        },
      },
    );
    const ids = (items.items ?? []).map((i) => i.contentDetails.videoId);
    let videos: unknown[] = [];
    if (ids.length) {
      const v = await this.#api<
        {
          items?: Array<
            {
              id: string;
              snippet?: Record<string, unknown>;
              status?: Record<string, unknown>;
              statistics?: Record<string, unknown>;
            }
          >;
        }
      >(
        "GET",
        "/youtube/v3/videos",
        { query: { part: "snippet,status,statistics", id: ids.join(",") } },
      );
      videos = (v.items ?? []).map((x) =>
        stripUndefined({
          id: x.id,
          title: x.snippet?.title,
          publishedAt: x.snippet?.publishedAt,
          privacyStatus: x.status?.privacyStatus,
          publishAt: x.status?.publishAt,
          uploadStatus: x.status?.uploadStatus,
          views: x.statistics?.viewCount,
        })
      );
    }
    return stripUndefined({
      channel: { id: channel.id, title: channel.snippet?.title },
      videos,
      nextPageToken: items.nextPageToken,
    });
  }
}

function stripUndefined<T extends Record<string, unknown>>(o: T): T {
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o;
}

export function describeApiError(status: number, text: string): string {
  let reason = "";
  let message = text.slice(0, 400);
  try {
    const e = JSON.parse(text).error;
    reason = e?.errors?.[0]?.reason ?? e?.status ?? "";
    message = e?.message ?? message;
  } catch {
    // not JSON
  }
  const hints: Record<string, string> = {
    quotaExceeded:
      "Daily quota of the Google Cloud project is used up (resets at midnight Pacific Time).",
    uploadLimitExceeded:
      "The channel hit YouTube's upload limit; try again later.",
    forbidden: "The account lacks permission for this video/channel.",
    youtubeSignupRequired: "The Google account has no YouTube channel yet.",
  };
  return `YouTube API ${status}${reason ? ` (${reason})` : ""}: ${message}${
    hints[reason] ? ` ${hints[reason]}` : ""
  }`;
}
