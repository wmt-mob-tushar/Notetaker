// Thin Google OAuth + Calendar REST client. All network goes through globalThis.fetch (mocked in tests).
// Nothing here logs or returns tokens, codes or the client secret; error messages carry only Google's public error text.
export const CAL_SCOPE = "https://www.googleapis.com/auth/calendar.events.readonly";
export const LIST_SCOPE = "https://www.googleapis.com/auth/calendar.calendarlist.readonly";   // only to list the user's calendars (names/colours), not their events
export const SCOPES = ["openid", "email", "profile", CAL_SCOPE, LIST_SCOPE];

const URLS = {
  auth: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  cal: "https://www.googleapis.com/calendar/v3",
};

export function googleEnv() {
  return {
    clientId: process.env.GOOGLE_CLIENT_ID || "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
    redirectUri: process.env.GOOGLE_REDIRECT_URI || "",
    webhookUrl: process.env.GOOGLE_WEBHOOK_URL || "",
    webhookSecret: process.env.GOOGLE_WEBHOOK_SECRET || "",
  };
}
/** True when OAuth can run (connect + callback). The webhook is optional: without it the 1-minute poll keeps things fresh. */
export function oauthConfigured() { const e = googleEnv(); return !!(e.clientId && e.clientSecret && e.redirectUri && process.env.TOKEN_ENCRYPTION_KEY); }
export function webhookConfigured() { const e = googleEnv(); return !!(e.webhookUrl && e.webhookSecret); }

/** Refresh token revoked/expired, or access denied: the user must reconnect. Never retried. */
export class GoogleAuthError extends Error {}
/** HTTP 410: the sync token (or page token) is no longer valid -> full resync. */
export class GoogleGoneError extends Error {}
export class GoogleHttpError extends Error { constructor(public status: number, message: string) { super(message); } }

// ---- retry / backoff ---------------------------------------------------------------------
export const retry = { maxAttempts: 5, baseMs: 500, maxMs: 30_000 };
export const sleeper = { sleep: (ms: number) => new Promise<void>(r => setTimeout(r, ms)) };   // tests replace this

async function rateLimited403(res: Response): Promise<boolean> {
  try {
    const j: any = await res.clone().json();
    return (j?.error?.errors || []).some((e: any) => ["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded"].includes(e.reason));
  } catch { return false; }
}

/** fetch with exponential backoff + jitter on network errors, 429, 5xx and Calendar's 403 rate-limit replies. */
export async function request(url: string, init: RequestInit = {}): Promise<Response> {
  const wait = (i: number, retryAfter?: string | null) => {
    const ra = Number(retryAfter);
    const ms = ra > 0 ? ra * 1000 : retry.baseMs * 2 ** i + Math.random() * retry.baseMs;
    return sleeper.sleep(Math.min(ms, retry.maxMs));
  };
  for (let i = 0; ; i++) {
    const last = i >= retry.maxAttempts - 1;
    let res: Response;
    try { res = await globalThis.fetch(url, init); }
    catch { if (last) throw new GoogleHttpError(0, "network error talking to Google"); await wait(i); continue; }
    if (!last && (res.status === 429 || res.status >= 500 || (res.status === 403 && await rateLimited403(res)))) { await wait(i, res.headers.get("retry-after")); continue; }
    return res;
  }
}

async function fail(res: Response, what: string): Promise<never> {
  const j: any = await res.json().catch(() => ({}));
  const msg = String(j?.error?.message || j?.error_description || (typeof j?.error === "string" ? j.error : "") || res.statusText || "").slice(0, 200);
  throw new GoogleHttpError(res.status, `${what} failed (${res.status})${msg ? `: ${msg}` : ""}`);
}

const form = (o: Record<string, string>) => new URLSearchParams(o);

// ---- OAuth -------------------------------------------------------------------------------
export function consentUrl(state: string): string {
  const e = googleEnv();
  const u = new URL(URLS.auth);
  u.search = new URLSearchParams({
    client_id: e.clientId, redirect_uri: e.redirectUri, response_type: "code", scope: SCOPES.join(" "),
    access_type: "offline", prompt: "consent", include_granted_scopes: "true", state,
  }).toString();
  return u.toString();
}

export type TokenResponse = { access_token: string; refresh_token?: string; expires_in: number; scope?: string; id_token?: string };

async function tokenCall(body: Record<string, string>, what: string): Promise<TokenResponse> {
  const res = await request(URLS.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form(body) });
  if (res.ok) return await res.json() as TokenResponse;
  const j: any = await res.clone().json().catch(() => ({}));
  if (j?.error === "invalid_grant") throw new GoogleAuthError("Google rejected the stored authorisation (invalid_grant)");
  return fail(res, what);
}

export function exchangeCode(code: string): Promise<TokenResponse> {
  const e = googleEnv();
  return tokenCall({ code, client_id: e.clientId, client_secret: e.clientSecret, redirect_uri: e.redirectUri, grant_type: "authorization_code" }, "token exchange");
}

export function refreshAccessToken(refreshToken: string): Promise<TokenResponse> {
  const e = googleEnv();
  return tokenCall({ refresh_token: refreshToken, client_id: e.clientId, client_secret: e.clientSecret, grant_type: "refresh_token" }, "token refresh");
}

/** Claims from the id_token Google returned directly from its token endpoint over TLS (checked for issuer/audience/expiry). */
export function idTokenClaims(idToken: string | undefined) {
  if (!idToken) throw new Error("Google did not return an id_token");
  let c: any;
  try { c = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8")); } catch { throw new Error("Malformed id_token"); }
  if (!["https://accounts.google.com", "accounts.google.com"].includes(c.iss)) throw new Error("id_token issuer mismatch");
  if (c.aud !== googleEnv().clientId) throw new Error("id_token audience mismatch");
  if (!(c.exp * 1000 > Date.now())) throw new Error("id_token expired");
  if (!c.sub || !c.email) throw new Error("id_token is missing sub/email");
  return { sub: String(c.sub), email: String(c.email).toLowerCase(), emailVerified: c.email_verified === true || c.email_verified === "true", name: c.name ? String(c.name) : null };
}

export async function revokeToken(token: string) {
  const res = await request(URLS.revoke, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form({ token }) });
  if (!res.ok && res.status !== 400) await fail(res, "token revoke");   // 400 = already invalid
}

// ---- Calendar ----------------------------------------------------------------------------
export type GEvent = Record<string, any>;
export type EventsPage = { items?: GEvent[]; nextPageToken?: string; nextSyncToken?: string; timeZone?: string };

const auth = (token: string) => ({ authorization: `Bearer ${token}` });
const calPath = (id: string) => `${URLS.cal}/calendars/${encodeURIComponent(id)}`;

export async function listEvents(token: string, calendarId: string, params: Record<string, string | undefined>): Promise<EventsPage> {
  const u = new URL(`${calPath(calendarId)}/events`);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  const res = await request(u.toString(), { headers: auth(token) });
  if (res.status === 410) throw new GoogleGoneError("sync token expired (410)");
  if (!res.ok) return fail(res, "events.list");
  return await res.json() as EventsPage;
}

export async function watchEvents(token: string, calendarId: string, body: { id: string; address: string; token: string }) {
  const res = await request(`${calPath(calendarId)}/events/watch`, {
    method: "POST", headers: { ...auth(token), "content-type": "application/json" },
    body: JSON.stringify({ id: body.id, type: "web_hook", address: body.address, token: body.token }),
  });
  if (!res.ok) return fail(res, "events.watch");
  const j: any = await res.json();
  return { id: String(j.id), resourceId: String(j.resourceId), expiration: Number(j.expiration) };
}

export async function stopChannel(token: string, id: string, resourceId: string) {
  const res = await request(`${URLS.cal}/channels/stop`, {
    method: "POST", headers: { ...auth(token), "content-type": "application/json" }, body: JSON.stringify({ id, resourceId }),
  });
  if (!res.ok && res.status !== 404) await fail(res, "channels.stop");   // 404 = already expired
}

export type GCalendar = { id: string; summary?: string; summaryOverride?: string; primary?: boolean; accessRole?: string; backgroundColor?: string; selected?: boolean; deleted?: boolean };
export async function listCalendars(token: string): Promise<GCalendar[]> {
  const res = await request(`${URLS.cal}/users/me/calendarList?minAccessRole=reader&maxResults=100&fields=items(id,summary,summaryOverride,primary,accessRole,backgroundColor,deleted)`, { headers: auth(token) });
  if (!res.ok) return fail(res, "calendarList.list");
  return ((await res.json() as any).items || []) as GCalendar[];
}
