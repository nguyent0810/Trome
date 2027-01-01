/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// OAuth 2.0 for installed (desktop) apps with a loopback redirect and PKCE.
// Reference (read 2027-01-01):
//   https://developers.google.com/identity/protocols/oauth2/native-app
//   - auth endpoint https://accounts.google.com/o/oauth2/v2/auth
//   - token endpoint https://oauth2.googleapis.com/token
//   - redirect http://127.0.0.1:<random port>, still supported for desktop
//     clients; PKCE S256 recommended; desktop apps are public clients, the
//     client_secret is optional but sent when present.
//   https://developers.google.com/identity/protocols/oauth2#expiration
//   - a project whose consent screen is "External" + "Testing" gets refresh
//     tokens that expire after 7 days; publish the app to avoid re-auth.

export const SCOPES = [
  // videos.insert / thumbnails.set
  "https://www.googleapis.com/auth/youtube.upload",
  // videos.update, videos.list(mine), playlistItems.insert
  "https://www.googleapis.com/auth/youtube",
];

export interface ClientSecret {
  clientId: string;
  clientSecret?: string;
  authUri: string;
  tokenUri: string;
}

export interface StoredToken {
  access_token: string;
  refresh_token?: string;
  /** Epoch ms when access_token expires. */
  expiry_date: number;
  scope?: string;
  token_type?: string;
}

/** Parse Google's downloaded client_secret*.json (Desktop app type). */
export function parseClientSecret(raw: string): ClientSecret {
  let data: Record<string, Record<string, unknown>>;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("client_secret.json is not valid JSON.");
  }
  const c = data.installed;
  if (!c) {
    throw new Error(
      data.web
        ? 'client_secret.json is for a "Web application" client. Create an OAuth client of type "Desktop app" instead.'
        : 'client_secret.json has no "installed" section (expected a Desktop app OAuth client).',
    );
  }
  if (typeof c.client_id !== "string") {
    throw new Error("client_secret.json: missing client_id.");
  }
  return {
    clientId: c.client_id,
    clientSecret: typeof c.client_secret === "string"
      ? c.client_secret
      : undefined,
    authUri: typeof c.auth_uri === "string"
      ? c.auth_uri
      : "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUri: typeof c.token_uri === "string"
      ? c.token_uri
      : "https://oauth2.googleapis.com/token",
  };
}

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function pkcePair(): Promise<
  { verifier: string; challenge: string }
> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

export function buildAuthUrl(
  secret: ClientSecret,
  redirectUri: string,
  challenge: string,
  state: string,
): string {
  const url = new URL(secret.authUri);
  url.searchParams.set("client_id", secret.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", SCOPES.join(" "));
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", state);
  return url.toString();
}

const PAGE = (msg: string) =>
  `<!doctype html><meta charset="utf-8"><title>Trome · YouTube</title><body style="font:16px system-ui;padding:3em;text-align:center"><p>${msg}</p></body>`;

export interface LoopbackListener {
  redirectUri: string;
  /** Resolves with the authorization code, rejects on error/denial. */
  code: Promise<string>;
  close(): Promise<void>;
}

/** Listen on 127.0.0.1:<random port> for Google's redirect. */
export function listenLoopback(
  expectedState: string,
  timeoutMs = 10 * 60_000,
): LoopbackListener {
  let resolve!: (code: string) => void;
  let reject!: (e: Error) => void;
  const code = new Promise<string>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  // The caller closes the listener once `code` settles, so an abandoned
  // consent page does not keep a port open forever.
  const timer = setTimeout(
    () =>
      reject(
        new Error(
          "Consent was not completed within 10 minutes. Call youtube_auth again.",
        ),
      ),
    timeoutMs,
  );
  code.finally(() => clearTimeout(timer)).catch(() => {});
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    (req) => {
      const url = new URL(req.url);
      const err = url.searchParams.get("error");
      const got = url.searchParams.get("code");
      if (!err && !got) return new Response("", { status: 404 });
      if (url.searchParams.get("state") !== expectedState) {
        return new Response(
          PAGE("State không khớp, hãy chạy lại youtube_auth."),
          {
            status: 400,
            headers: { "content-type": "text/html; charset=utf-8" },
          },
        );
      }
      if (err) {
        reject(new Error(`Google returned error: ${err}`));
        return new Response(
          PAGE(`Chưa cấp quyền (${err}). Bạn có thể đóng tab này.`),
          {
            headers: { "content-type": "text/html; charset=utf-8" },
          },
        );
      }
      resolve(got!);
      return new Response(
        PAGE("Đã kết nối YouTube với Trome. Bạn có thể đóng tab này."),
        {
          headers: { "content-type": "text/html; charset=utf-8" },
        },
      );
    },
  );
  const addr = server.addr as Deno.NetAddr;
  return {
    redirectUri: `http://127.0.0.1:${addr.port}`,
    code,
    close: async () => {
      clearTimeout(timer);
      reject(new Error("Consent flow cancelled."));
      await server.shutdown();
    },
  };
}

async function tokenRequest(
  fetchFn: typeof fetch,
  secret: ClientSecret,
  params: Record<string, string>,
): Promise<Record<string, unknown>> {
  const body = new URLSearchParams({ client_id: secret.clientId, ...params });
  if (secret.clientSecret) body.set("client_secret", secret.clientSecret);
  const res = await fetchFn(secret.tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const e = new Error(
      `Token endpoint ${res.status}: ${data.error ?? ""} ${
        data.error_description ?? ""
      }`.trim(),
    );
    (e as Error & { oauthError?: unknown }).oauthError = data.error;
    throw e;
  }
  return data;
}

function toStored(
  data: Record<string, unknown>,
  now: number,
  prev?: StoredToken,
): StoredToken {
  return {
    access_token: String(data.access_token),
    refresh_token: (data.refresh_token as string | undefined) ??
      prev?.refresh_token,
    expiry_date: now + Number(data.expires_in ?? 3600) * 1000,
    scope: (data.scope as string | undefined) ?? prev?.scope,
    token_type: (data.token_type as string | undefined) ?? prev?.token_type,
  };
}

export async function exchangeCode(
  fetchFn: typeof fetch,
  secret: ClientSecret,
  code: string,
  verifier: string,
  redirectUri: string,
  now = Date.now(),
): Promise<StoredToken> {
  const data = await tokenRequest(fetchFn, secret, {
    code,
    code_verifier: verifier,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
  });
  return toStored(data, now);
}

export async function refreshToken(
  fetchFn: typeof fetch,
  secret: ClientSecret,
  token: StoredToken,
  now = Date.now(),
): Promise<StoredToken> {
  if (!token.refresh_token) {
    throw new Error("No refresh token stored. Run youtube_auth again.");
  }
  try {
    const data = await tokenRequest(fetchFn, secret, {
      grant_type: "refresh_token",
      refresh_token: token.refresh_token,
    });
    return toStored(data, now, token);
  } catch (e) {
    if ((e as { oauthError?: unknown }).oauthError === "invalid_grant") {
      throw new Error(
        'YouTube authorization expired or was revoked (invalid_grant). Run youtube_auth again. If this happens every 7 days, the Google Cloud OAuth consent screen is in "Testing"; publish it ("In production") to keep refresh tokens.',
      );
    }
    throw e;
  }
}
