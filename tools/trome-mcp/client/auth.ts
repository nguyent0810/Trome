/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// Ported from Floorp-Projects/floorp-mcp-server (master, src/auth.ts, MPL-2.0)
// and adapted for Deno + Trome: TROME_* variables first, FLOORP_* kept.

/** Default port of the OS API (pref `floorp.os.server.port`). */
export const DEFAULT_PORT = 58261;

export const TOKEN_ENVS = ["TROME_OS_TOKEN", "FLOORP_OS_TOKEN"] as const;
export const PORT_ENVS = ["TROME_OS_PORT", "FLOORP_OS_PORT"] as const;

/** Display path of the token file, without the user's home directory. */
export const TOKEN_FILE_DISPLAY = "~/.floorp/os-server-token";

/** Where a resolved token came from (never the token itself). */
export type TokenSource = "env" | "file" | "none";

export interface ResolvedToken {
  token: string;
  source: TokenSource;
}

export interface AuthEnv {
  /** Environment lookup; defaults to `Deno.env.get`. */
  getEnv?: (name: string) => string | undefined;
  /** Home directory; defaults to USERPROFILE / HOME. */
  home?: string;
  /** Synchronous file reader; defaults to `Deno.readTextFileSync`. */
  readFile?: (path: string) => string;
}

/**
 * Tokens Trome generates are UUIDs. Anything outside visible ASCII would be
 * an invalid header value, and fetch would echo the header (the secret) in
 * its error message.
 */
const TOKEN_RE = /^[\x21-\x7E]+$/;

export function isHeaderSafeToken(token: string): boolean {
  return TOKEN_RE.test(token);
}

function defaultGetEnv(name: string): string | undefined {
  try {
    return Deno.env.get(name);
  } catch {
    return undefined;
  }
}

export function homeDir(getEnv = defaultGetEnv): string {
  return getEnv("USERPROFILE") ?? getEnv("HOME") ?? ".";
}

export function tokenFilePath(home: string): string {
  const sep = home.includes("\\") ? "\\" : "/";
  return `${home.replace(/[\\/]+$/, "")}${sep}.floorp${sep}os-server-token`;
}

/**
 * Bearer token: TROME_OS_TOKEN, then FLOORP_OS_TOKEN, then the token file the
 * browser writes when the OS API starts. Read on every request so a Trome
 * started (or a token rotated) after this process still works.
 */
export function resolveToken(env: AuthEnv = {}): ResolvedToken {
  const getEnv = env.getEnv ?? defaultGetEnv;
  for (const name of TOKEN_ENVS) {
    const v = getEnv(name)?.trim();
    if (v) return checked(v, "env", name);
  }
  const read = env.readFile ?? ((p: string) => Deno.readTextFileSync(p));
  let fromFile: string;
  try {
    fromFile = read(tokenFilePath(env.home ?? homeDir(getEnv))).trim();
  } catch {
    return { token: "", source: "none" };
  }
  return fromFile
    ? checked(fromFile, "file", TOKEN_FILE_DISPLAY)
    : { token: "", source: "none" };
}

function checked(
  token: string,
  source: "env" | "file",
  where: string,
): ResolvedToken {
  if (!TOKEN_RE.test(token)) {
    throw new Error(
      `The OS API token from ${where} contains characters that cannot be sent in an HTTP header (spaces, line breaks or non-ASCII); fix ${where}.`,
    );
  }
  return { token, source };
}

/** OS API port: TROME_OS_PORT, then FLOORP_OS_PORT, else 58261. */
export function resolvePort(
  getEnv: (name: string) => string | undefined = defaultGetEnv,
): number {
  for (const name of PORT_ENVS) {
    const raw = getEnv(name)?.trim();
    if (!raw || !/^\d+$/.test(raw)) continue;
    const port = Number(raw);
    if (port >= 1 && port <= 65535) return port;
  }
  return DEFAULT_PORT;
}

/** What to tell Claude after a 401, naming the token source used. */
export function unauthorizedHint(source: TokenSource): string {
  switch (source) {
    case "env":
      return `The token from TROME_OS_TOKEN/FLOORP_OS_TOKEN was rejected; unset it to use ${TOKEN_FILE_DISPLAY}, or set it to the running Trome's token.`;
    case "file":
      return `The token in ${TOKEN_FILE_DISPLAY} was rejected; it may belong to another Trome/Floorp instance or was rotated. Restart the Trome you want to control (it rewrites the file) or set TROME_OS_TOKEN.`;
    case "none":
      return `No token found: enable "Claude điều khiển Trome" in Trome settings (about:hub#/trome) so Trome writes ${TOKEN_FILE_DISPLAY}, or set TROME_OS_TOKEN.`;
  }
}
