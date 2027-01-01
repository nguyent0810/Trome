/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// HTTP client for the Trome OS API (127.0.0.1 only). Request plumbing is
// ported from Floorp-Projects/floorp-mcp-server (master, src/client.ts,
// MPL-2.0); the per-route methods were replaced by one generic `request`
// because the tool layer maps each tool to its route directly.

import {
  type AuthEnv,
  resolvePort,
  resolveToken,
  type TokenSource,
  unauthorizedHint,
} from "./auth.ts";

export type HttpMethod = "GET" | "POST" | "DELETE";

export type QueryValue = string | number | boolean | undefined | null;

export interface RequestOptions {
  query?: Record<string, QueryValue>;
  body?: unknown;
  /** Abort after this many ms (default 90 s). */
  timeoutMs?: number;
}

export type TromeErrorKind =
  | "unreachable"
  | "unauthorized"
  | "forbidden"
  | "route_missing"
  | "not_found"
  | "bad_request"
  | "server"
  | "timeout";

/** Error with a message written for Claude: what happened and what to do. */
export class TromeError extends Error {
  constructor(
    readonly kind: TromeErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "TromeError";
  }
}

export interface OsClientOptions {
  /** Fixed port; default TROME_OS_PORT / FLOORP_OS_PORT / 58261 (read per request). */
  port?: number;
  /** Fixed token (tests); default resolved per request from env / token file. */
  token?: string;
  auth?: AuthEnv;
  fetch?: typeof fetch;
  host?: string;
  defaultTimeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 90_000;

export const HIDDEN_PREFIX = "hidden:";

export function isHiddenId(id: string): boolean {
  return id.startsWith(HIDDEN_PREFIX);
}

export function hiddenId(raw: string): string {
  return `${HIDDEN_PREFIX}${raw}`;
}

export class OsClient {
  readonly #opts: OsClientOptions;
  readonly #fetch: typeof fetch;

  constructor(opts: OsClientOptions = {}) {
    this.#opts = opts;
    this.#fetch = opts.fetch ?? fetch;
  }

  get port(): number {
    return this.#opts.port ?? resolvePort(this.#opts.auth?.getEnv);
  }

  get baseUrl(): string {
    return `http://${this.#opts.host ?? "127.0.0.1"}:${this.port}`;
  }

  /**
   * `/tabs/instances/<id><suffix>`, or `/scraper/instances/<raw><suffix>` for
   * hidden ids. Hidden (scraper) ids are handed out as `hidden:<raw>` so they
   * stay routable after this process restarts.
   */
  instancePath(id: string, suffix = ""): string {
    if (isHiddenId(id)) {
      return `/scraper/instances/${
        encodeURIComponent(id.slice(HIDDEN_PREFIX.length))
      }${suffix}`;
    }
    return `/tabs/instances/${encodeURIComponent(id)}${suffix}`;
  }

  /**
   * The server answers a bare `{"error":"not found"}` both for unknown routes
   * and for unwrapped instance routes whose instance is gone. For instance
   * paths ask `/exists` to tell the two apart.
   */
  async #classifyMissing(
    pathname: string,
    label: string,
    err: TromeError,
  ): Promise<TromeError> {
    const m = pathname.match(/^\/(tabs|scraper)\/instances\/([^/]+)/);
    if (!m) return err;
    let exists: boolean | undefined;
    try {
      const res = await this.#fetch(
        new URL(`/${m[1]}/instances/${m[2]}/exists`, this.baseUrl),
        { headers: this.#headers(), signal: AbortSignal.timeout(5000) },
      );
      if (res.ok) exists = ((await res.json()) as { exists?: boolean }).exists;
      else await res.body?.cancel();
    } catch {
      exists = undefined;
    }
    if (exists === true) return err;
    return instanceGone(label, "not found", 404);
  }

  #headers(): Record<string, string> {
    const { token } = this.#auth();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  #auth(): { token: string; source: TokenSource } {
    if (this.#opts.token !== undefined) {
      return { token: this.#opts.token, source: "env" };
    }
    return resolveToken(this.#opts.auth);
  }

  async request<T = unknown>(
    method: HttpMethod,
    path: string,
    opts: RequestOptions = {},
  ): Promise<T> {
    const url = new URL(path, this.baseUrl);
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v !== undefined && v !== null && v !== "") {
        url.searchParams.set(k, String(v));
      }
    }
    const { token, source } = this.#auth();
    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    let body: string | undefined;
    if (method !== "GET" && opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.body);
    }
    const timeoutMs = opts.timeoutMs ?? this.#opts.defaultTimeoutMs ??
      DEFAULT_TIMEOUT_MS;
    const signal = AbortSignal.timeout(timeoutMs);
    const label = `${method} ${url.pathname}`;

    let res: Response;
    try {
      res = await this.#fetch(url, { method, headers, body, signal });
    } catch (e) {
      if (e instanceof DOMException && e.name === "TimeoutError") {
        throw new TromeError(
          "timeout",
          `${label} timed out after ${timeoutMs} ms. The page may still be working; check with trome_read or retry with a larger timeout.`,
        );
      }
      throw new TromeError(
        "unreachable",
        `Cannot reach the Trome OS API at ${this.baseUrl}. Either Trome is not running, or "Claude điều khiển Trome" (pref floorp.os.enabled) is off. Ask the user to open Trome and turn it on in about:hub#/trome. If Trome uses another port, set TROME_OS_PORT.`,
      );
    }

    const text = await res.text();
    if (!res.ok) {
      const err = toError(res.status, text, label, source);
      if (err.kind === "route_missing") {
        throw await this.#classifyMissing(url.pathname, label, err);
      }
      throw err;
    }
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return text as T;
    }
  }
}

function errorMessage(text: string): string {
  try {
    const parsed = JSON.parse(text) as { error?: unknown };
    if (typeof parsed?.error === "string") return parsed.error;
  } catch {
    // not JSON
  }
  return text.slice(0, 500);
}

function toError(
  status: number,
  text: string,
  label: string,
  source: TokenSource,
): TromeError {
  const msg = errorMessage(text);
  if (status === 401) {
    return new TromeError(
      "unauthorized",
      `Trome rejected the request (401). ${unauthorizedHint(source)}`,
      status,
    );
  }
  if (status === 403) {
    return new TromeError(
      "forbidden",
      `${label} is turned off in Trome (403: ${msg}).`,
      status,
    );
  }
  if (status === 404 && msg === "not found") {
    return new TromeError(
      "route_missing",
      `This Trome build has no route ${label}. Update Trome to a build with the Claude/MCP routes, or use trome_raw_request with an existing route.`,
      status,
    );
  }
  if (status === 404) return instanceGone(label, msg, status);
  if (status >= 400 && status < 500) {
    return new TromeError(
      "bad_request",
      `${label} → ${status}: ${msg}`,
      status,
    );
  }
  return new TromeError("server", `${label} → ${status}: ${msg}`, status);
}

function instanceGone(label: string, msg: string, status: number): TromeError {
  return new TromeError(
    "not_found",
    `${label}: ${msg}. The instance is gone (tab closed or Trome restarted); list tabs with trome_tabs {action:"list"} and open or attach again.`,
    status,
  );
}
