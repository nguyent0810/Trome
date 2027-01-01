/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// YouTube Data API v3 tools (official API, no browser automation needed).

import { z } from "zod";
import { json, text } from "../format/content.ts";
import { defineTool, type ToolDef } from "./shared.ts";

const privacy = z
  .enum(["public", "unlisted", "private"])
  .optional();

const auth = defineTool({
  name: "youtube_auth",
  title: "Connect YouTube",
  description:
    'Connect the user\'s YouTube channel (OAuth, once; token is refreshed automatically). action "connect" (default) opens Google\'s consent page in a new tab of the USER\'s Trome window — they must pick the account and approve — and waits up to waitSeconds. If it returns "pending", tell the user to finish in the browser (or give them the URL), then call again. action "status" / "disconnect". Needs %USERPROFILE%\\.trome\\client_secret.json (Desktop OAuth client).',
  schema: {
    action: z.enum(["connect", "status", "disconnect"]).optional(),
    waitSeconds: z.number().int().min(0).max(600).optional(),
    restart: z.boolean().optional().describe("Start a fresh consent flow."),
  },
  run: async (a, { youtube }) => {
    const action = a.action ?? "connect";
    if (action === "status") return json(await youtube.status());
    if (action === "disconnect") {
      await youtube.disconnect();
      return text(
        "YouTube token removed. (To fully revoke, the user can remove access at myaccount.google.com/permissions.)",
      );
    }
    const r = await youtube.auth((a.waitSeconds ?? 120) * 1000, a.restart);
    if (r.state === "done") return text("YouTube connected.");
    if (r.state === "failed") {
      throw new Error(`YouTube authorization failed: ${r.error}`);
    }
    return json({
      state: "pending",
      openedInTrome: r.opened,
      url: r.url,
      next: r.opened
        ? "Consent page is open in the user's Trome window. Ask the user to approve, then call youtube_auth again."
        : "Could not open Trome. Give the user this URL to open in Trome, then call youtube_auth again.",
    });
  },
});

const upload = defineTool({
  name: "youtube_upload",
  title: "Upload video to YouTube",
  description:
    'Upload a local video file (absolute path, any size up to 256 GiB) via the YouTube Data API with a resumable, auto-retrying upload. Sets title (≤100 chars), description, tags, categoryId (default "22" People & Blogs), privacyStatus (default "private"; use "public"/"unlisted" when the user wants), publishAt (ISO time, schedules publication, forces private until then), madeForKids (default false), thumbnailPath, playlistId. Reports progress. Quota: 1 call from the project\'s upload bucket (default 100 uploads/day); thumbnail and playlist add 50 units each. Run youtube_auth first.',
  schema: {
    path: z.string().min(1),
    title: z.string().min(1),
    description: z.string().optional(),
    tags: z.array(z.string()).optional(),
    categoryId: z.string().optional(),
    privacyStatus: privacy,
    publishAt: z.string().optional(),
    madeForKids: z.boolean().optional(),
    notifySubscribers: z.boolean().optional(),
    defaultLanguage: z.string().optional().describe('e.g. "vi".'),
    embeddable: z.boolean().optional(),
    license: z.enum(["youtube", "creativeCommon"]).optional(),
    containsSyntheticMedia: z.boolean().optional().describe(
      "Disclose realistic AI-altered/synthetic content.",
    ),
    thumbnailPath: z.string().optional().describe("JPEG/PNG path."),
    playlistId: z.string().optional(),
  },
  run: async (a, { youtube, progress }) => {
    let lastPct = -1;
    const result = await youtube.upload(a, async (sent, total) => {
      const pct = Math.floor((sent / total) * 100);
      if (pct === lastPct) return;
      lastPct = pct;
      console.error(
        `[trome-mcp] youtube_upload ${pct}% (${sent}/${total} bytes)`,
      );
      await progress(sent, total, `Uploaded ${pct}%`);
    });
    return json(result);
  },
});

const update = defineTool({
  name: "youtube_update_video",
  title: "Update YouTube video",
  description:
    "Change an uploaded video's title, description, tags, category, privacy, schedule (publishAt, needs private), madeForKids, embeddable, thumbnail or add it to a playlist. Only given fields change; the rest is kept. Costs 50 quota units (+50 for thumbnail/playlist).",
  schema: {
    videoId: z.string().min(1),
    title: z.string().optional(),
    description: z.string().optional(),
    tags: z.array(z.string()).optional(),
    categoryId: z.string().optional(),
    privacyStatus: privacy,
    publishAt: z.string().optional(),
    madeForKids: z.boolean().optional(),
    embeddable: z.boolean().optional(),
    defaultLanguage: z.string().optional(),
    thumbnailPath: z.string().optional(),
    playlistId: z.string().optional(),
  },
  run: async (a, { youtube }) => json(await youtube.update(a)),
});

const list = defineTool({
  name: "youtube_list_my_videos",
  title: "List my YouTube videos",
  description:
    "Newest uploads of the connected channel with privacy, schedule, upload/processing status and views. Use pageToken for more.",
  schema: {
    maxResults: z.number().int().min(1).max(50).optional(),
    pageToken: z.string().optional(),
  },
  annotations: { readOnlyHint: true },
  run: async (a, { youtube }) =>
    json(await youtube.listMine(a.maxResults ?? 20, a.pageToken)),
});

export const youtubeTools: ToolDef[] = [auth, upload, update, list];
