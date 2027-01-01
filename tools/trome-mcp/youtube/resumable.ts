/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// Resumable upload protocol, per
// https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
// (read 2027-01-01):
// - PUT chunks to the session URI with Content-Range: bytes FIRST-LAST/TOTAL;
//   every chunk but the last is a multiple of 256 KiB.
// - 308 Resume Incomplete + Range: bytes=0-N → next byte is N+1 (no Range =
//   nothing stored).
// - 500/502/503/504 and lost connections are retryable with exponential
//   backoff (honour Retry-After); before resuming, ask for the status with an
//   empty PUT and Content-Range: bytes */TOTAL, never assume what was stored.
// - 404 = session expired → start a new session from byte 0.
// - 200/201 = done, body is the video resource.

export const CHUNK_QUANTUM = 256 * 1024;
export const DEFAULT_CHUNK_SIZE = 32 * CHUNK_QUANTUM; // 8 MiB

export interface UploadSource {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array<ArrayBuffer>>;
}

export interface ResumableOptions {
  /** Creates a new upload session and returns its URI. */
  start: () => Promise<string>;
  source: UploadSource;
  contentType: string;
  /** Access token; `force` = refresh first (after a 401). */
  getToken: (force?: boolean) => Promise<string>;
  fetch?: typeof fetch;
  chunkSize?: number;
  maxRetries?: number;
  maxRestarts?: number;
  sleep?: (ms: number) => Promise<void>;
  onProgress?: (sent: number, total: number) => void | Promise<void>;
}

const RETRYABLE = new Set([500, 502, 503, 504]);

export function parseRangeEnd(range: string | null): number {
  if (!range) return 0;
  const m = range.match(/bytes=\d+-(\d+)/);
  return m ? Number(m[1]) + 1 : 0;
}

export function backoffMs(attempt: number, retryAfter: string | null): number {
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs >= 0) return secs * 1000;
  }
  return Math.min(1000 * 2 ** attempt, 60_000);
}

function normalizeChunk(size: number): number {
  const n = Math.max(1, Math.round(size / CHUNK_QUANTUM));
  return n * CHUNK_QUANTUM;
}

type Outcome =
  | { done: true; resource: unknown }
  | { done: false; offset: number };

export async function resumableUpload(o: ResumableOptions): Promise<unknown> {
  const fetchFn = o.fetch ?? fetch;
  const sleep = o.sleep ??
    ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const chunk = normalizeChunk(o.chunkSize ?? DEFAULT_CHUNK_SIZE);
  const maxRetries = o.maxRetries ?? 8;
  const maxRestarts = o.maxRestarts ?? 2;
  const total = o.source.size;
  if (total <= 0) throw new Error("File is empty.");

  let session = await o.start();
  let offset = 0;
  let retries = 0;
  let restarts = 0;
  let forceToken = false;

  const put = async (
    headers: Record<string, string>,
    body?: Uint8Array<ArrayBuffer>,
  ) => {
    const token = await o.getToken(forceToken);
    forceToken = false;
    return await fetchFn(session, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, ...headers },
      body,
    });
  };

  const interpret = async (res: Response): Promise<Outcome | Response> => {
    if (res.status === 200 || res.status === 201) {
      return { done: true, resource: await res.json() };
    }
    if (res.status === 308) {
      await res.body?.cancel();
      return { done: false, offset: parseRangeEnd(res.headers.get("Range")) };
    }
    return res;
  };

  /** Ask the server how much it has (empty PUT). */
  const queryStatus = async (): Promise<Outcome | Response> =>
    interpret(
      await put({ "Content-Range": `bytes */${total}`, "Content-Length": "0" }),
    );

  let needStatus = false;
  while (true) {
    let outcome: Outcome | Response | undefined;
    try {
      if (needStatus) {
        outcome = await queryStatus();
      } else {
        const end = Math.min(offset + chunk, total) - 1;
        const bytes = await o.source.read(offset, end - offset + 1);
        outcome = await interpret(
          await put(
            {
              "Content-Range": `bytes ${offset}-${end}/${total}`,
              "Content-Type": o.contentType,
            },
            bytes,
          ),
        );
      }
    } catch (e) {
      // Lost connection: back off, then check status before resuming.
      if (retries >= maxRetries) {
        throw new Error(
          `Upload failed after ${retries} retries: ${(e as Error).message}`,
        );
      }
      await sleep(backoffMs(retries++, null));
      needStatus = true;
      continue;
    }

    if (!(outcome instanceof Response)) {
      needStatus = false;
      if (outcome.done) {
        await o.onProgress?.(total, total);
        return outcome.resource;
      }
      if (outcome.offset > offset) retries = 0;
      offset = outcome.offset;
      await o.onProgress?.(offset, total);
      continue;
    }

    const res = outcome;
    const bodyText = await res.text().catch(() => "");
    if (RETRYABLE.has(res.status)) {
      if (retries >= maxRetries) {
        throw new Error(
          `Upload failed: ${res.status} after ${retries} retries. ${
            bodyText.slice(0, 300)
          }`,
        );
      }
      await sleep(backoffMs(retries++, res.headers.get("Retry-After")));
      needStatus = true;
      continue;
    }
    if (res.status === 401) {
      if (retries >= maxRetries) {
        throw new Error("Upload failed: 401 after token refresh.");
      }
      retries++;
      forceToken = true;
      needStatus = true;
      continue;
    }
    if (res.status === 404 || res.status === 410) {
      if (restarts >= maxRestarts) {
        throw new Error(
          `Upload session expired ${restarts + 1} times; giving up.`,
        );
      }
      restarts++;
      session = await o.start();
      offset = 0;
      needStatus = false;
      await o.onProgress?.(0, total);
      continue;
    }
    throw new Error(
      `Upload failed: HTTP ${res.status}. ${bodyText.slice(0, 500)}`,
    );
  }
}

/** UploadSource reading a local file by ranges (no full read into memory). */
export async function fileSource(
  path: string,
): Promise<UploadSource & { close(): void }> {
  const file = await Deno.open(path, { read: true });
  const { size } = await file.stat();
  return {
    size,
    async read(offset, length) {
      const buf = new Uint8Array(length);
      await file.seek(offset, Deno.SeekMode.Start);
      let got = 0;
      while (got < length) {
        const n = await file.read(buf.subarray(got));
        if (n === null) break;
        got += n;
      }
      return got === length ? buf : buf.subarray(0, got);
    },
    close() {
      file.close();
    },
  };
}
