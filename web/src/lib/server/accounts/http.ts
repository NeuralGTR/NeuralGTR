import "server-only";

import { unstable_rethrow } from "next/navigation";

import { accountRoute, featureOffMessage, readFeatures, savedFeatures, type AccountFeatures } from "@/lib/accounts/features";
import { can, permissionsFor, type Permission, type StaffRole } from "@/lib/accounts/permissions";
import type { AccountsMode } from "@/lib/accounts/types";
import { requestSurface } from "@/lib/server/request-surface";
import { adminNeedsMfa, productOnly } from "@/lib/surface";

import { blockingMeter, rateLimitHeaders, untilText } from "@/lib/accounts/allowance";

import { behindCloudflare, cloudflareLocation, networkOf, proxyHops, requestAddress } from "./address";
import { GUEST_SITE_SHARE, accountSubject, allowanceStatus, guestSubject, monthEnd, recordSpend, siteMonth } from "./allowance";
import { clientTooOld, parseMinClients } from "./client-version";
import {
  AccountError,
  DEFAULT_SETTINGS,
  BEARER_METHODS,
  CLI_METHOD,
  MFA_FIRST,
  SESSION_MAX_DAYS,
  STRONG_METHODS,
  endSession,
  getSettings,
  getUser,
  limitFor,
  staffRoleOf,
  requestsToday,
  userForSession,
  type Client,
  type UserRow,
} from "./store";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * Request-level pieces shared by the account, admin and model routes: the accounts mode,
 * session cookies, origin checks, rate limits and the guards each route calls first.
 */

/** `NEURALGTR_ACCOUNTS`: `optional` (default: guests chat freely, accounts are offered), `required`, or `off`. */
export function accountsMode(): AccountsMode {
  const v = process.env.NEURALGTR_ACCOUNTS?.trim().toLowerCase();
  return v === "off" || v === "required" ? v : "optional";
}

export const SESSION_COOKIE = "ngtr_session";
export const MFA_COOKIE = "ngtr_mfa";
/** The one-time challenge of a passkey sign-in or setup (5 minutes). */
export const PASSKEY_COOKIE = "ngtr_passkey";
/** The one-time state of a Google sign-in round trip (10 minutes, docs/product/accounts.md#google-sign-in). */
export const GOOGLE_COOKIE = "ngtr_google";

/**
 * On HTTPS every cookie is named with the `__Host-` prefix (`__Host-ngtr_session`): browsers accept
 * such a cookie only with Secure, Path=/ and no Domain, so neither a subdomain nor a plain-http page
 * can set or overwrite it (no planted sessions). Plain http (local development) can't use the prefix.
 */
export const HOST_PREFIX = "__Host-";

function rawCookie(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

/**
 * A cookie of ours by its base name: the `__Host-` one when there is one, else the plain name (http,
 * and HTTPS sessions from before the prefix, which last until they expire; drop this fallback after
 * 2027-02-23, when the last of them has passed SESSION_MAX_DAYS).
 */
export function readCookie(request: Request, name: string): string | undefined {
  return rawCookie(request, HOST_PREFIX + name) ?? rawCookie(request, name);
}

/** HTTPS when the request (or the proxy in front, like Modal's) says so; `Secure` cookies need it. */
const isHttps = (request: Request) =>
  new URL(request.url).protocol === "https:" || request.headers.get("x-forwarded-proto")?.split(",")[0].trim() === "https";

const cookieLine = (name: string, value: string, maxAgeSeconds: number, secure: boolean) =>
  [`${name}=${encodeURIComponent(value)}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSeconds}`, ...(secure ? ["Secure"] : [])].join("; ");

/**
 * An httpOnly, SameSite=Lax cookie: page scripts can't read it and other sites can't send it with a
 * POST. On HTTPS it is Secure and `__Host-` prefixed.
 */
export function cookie(request: Request, name: string, value: string, maxAgeSeconds: number): string {
  const https = isHttps(request);
  return cookieLine(https ? HOST_PREFIX + name : name, value, maxAgeSeconds, https);
}

/**
 * The session cookie lives as long as a session can (SESSION_MAX_DAYS); the server decides sooner
 * endings (30 days idle, an hour on the console, a sign-out), so sliding use never outlives the cookie.
 */
export const sessionCookie = (request: Request, token: string) => cookie(request, SESSION_COOKIE, token, SESSION_MAX_DAYS * 86_400);

/** Lines that delete a cookie: the current name, and on HTTPS the plain one from before the prefix too. */
export function clearCookies(request: Request, name: string): string[] {
  const https = isHttps(request);
  return [cookie(request, name, "", 0), ...(https ? [cookieLine(name, "", 0, true)] : [])];
}

/** Which of the account's features are off in this browser (lib/accounts/features.ts), as names joined by dots. */
const FEATURES_COOKIE = "ngtr_features_off";
/** As long as browsers keep a cookie (400 days); GET /api/auth/session renews it, so a choice in use never runs out. */
const FEATURES_MAX_AGE_S = 400 * 86_400;

/** The switches of Settings → Your data for the browser that sent this request; all on without the cookie. */
export const featuresOf = (request: Request): AccountFeatures => readFeatures({ off: readCookie(request, FEATURES_COOKIE)?.split(".") });

/** Set-Cookie lines that keep these switches in this browser; none are kept when everything is on. */
export function featuresCookies(request: Request, features: AccountFeatures): string[] {
  const { off } = savedFeatures(features);
  return off.length ? [cookie(request, FEATURES_COOKIE, off.join("."), FEATURES_MAX_AGE_S)] : clearCookies(request, FEATURES_COOKIE);
}

/** One Set-Cookie line that deletes a cookie (its current name). */
export const clearCookie = (request: Request, name: string) => cookie(request, name, "", 0);

/** Every session token this browser sent (the prefixed and the old plain cookie). */
const sessionTokens = (request: Request) =>
  [rawCookie(request, HOST_PREFIX + SESSION_COOKIE), rawCookie(request, SESSION_COOKIE)].filter((t): t is string => !!t);

/**
 * Headers for a finished sign-in. The session this browser had before is ended, never reused or
 * upgraded (a new sign-in always gets a fresh token: no session fixation), any old plain-named
 * cookie is deleted, and the new session cookie is set. `extra` are more Set-Cookie lines.
 */
export async function signInHeaders(request: Request, token: string, extra: string[] = []): Promise<Headers> {
  for (const old of sessionTokens(request)) await endSession(old);
  const headers = new Headers();
  for (const line of clearCookies(request, SESSION_COOKIE).slice(1)) headers.append("Set-Cookie", line);
  headers.append("Set-Cookie", sessionCookie(request, token));
  for (const line of extra) headers.append("Set-Cookie", line);
  return headers;
}

/**
 * Headers that sign this browser out: every session token it sent is ended and its cookies deleted. The extension's
 * request ends its own token only (its cookies are the browser's, which it isn't signing out).
 */
export async function signOutHeaders(request: Request): Promise<Headers> {
  const bearer = bearerToken(request);
  if (bearer) {
    await endSession(bearer);
    return new Headers();
  }
  for (const old of sessionTokens(request)) await endSession(old);
  const headers = new Headers();
  for (const line of clearCookies(request, SESSION_COOKIE)) headers.append("Set-Cookie", line);
  return headers;
}

/** Headers carrying a rotated session token (after a security change), or none when there is none. */
export function rotatedHeaders(request: Request, token: string | undefined): Headers {
  const headers = new Headers();
  if (token) headers.append("Set-Cookie", sessionCookie(request, token));
  return headers;
}

const PROXY_HOPS = proxyHops(process.env.NEURALGTR_PROXY_HOPS);
const BEHIND_CLOUDFLARE = behindCloudflare(process.env.NEURALGTR_BEHIND_CLOUDFLARE);
/** `NEURALGTR_MIN_CLIENT`: the oldest desktop app and ngtr this server still answers (client-version.ts). */
const MIN_CLIENTS = parseMinClients(process.env.NEURALGTR_MIN_CLIENT);


export function clientOf(request: Request): Client {
  // Behind a proxy (Heroku's router, Modal's; docs/operations/hosting.md) the entry it appended to X-Forwarded-For is
  // the peer; behind Cloudflare too, that peer is a Cloudflare edge and CF-Connecting-IP names the visitor.
  const ip = requestAddress(request.headers, { hops: PROXY_HOPS, cloudflare: BEHIND_CLOUDFLARE });
  return { ip, userAgent: request.headers.get("user-agent") ?? "" };
}

/** Where Cloudflare says the visitor is, when this server is behind it (`cloudflareLocation`). */
export const locationOf = (request: Request) => cloudflareLocation(request.headers, { hops: PROXY_HOPS, cloudflare: BEHIND_CLOUDFLARE });

/** The key a per-address limit counts against: the address, or its /64 for IPv6. */
export { networkOf };

/**
 * The browser extension's session token, sent as `Authorization: Bearer` (docs/product/browser-extension.md#signing-in).
 * Browsers never add a Bearer header by themselves (only Basic, for HTTP auth), and another site's page can't send one
 * here without a CORS preflight this server never grants, so a request that carries one carries no ambient credentials.
 */
export function bearerToken(request: Request): string | undefined {
  const m = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(request.headers.get("authorization") ?? "");
  return m?.[1];
}

/**
 * Who sent the request. A cookie is a browser's session; an extension session never counts as one. A request with a
 * Bearer header is the extension's: only routes that say `bearer: true` accept it (`gate`'s model routes such as chat
 * and models, who is signed in, sign-out), only an extension session passes, and the cookies it may also carry are ignored. Everywhere else such a
 * request is signed out, so a token taken from the extension can't change the account.
 */
export async function currentUser(request: Request, opts: { bearer?: boolean } = {}): Promise<{ user: UserRow; sessionId: string; method: string } | null> {
  if (accountsMode() === "off") return null;
  const bearer = bearerToken(request);
  if (bearer || request.headers.has("authorization")) {
    if (!bearer || !opts.bearer) return null;
    const s = await userForSession(bearer, clientOf(request));
    return s && BEARER_METHODS.has(s.method) ? s : null;
  }
  const s = await userForSession(readCookie(request, SESSION_COOKIE), clientOf(request));
  return s && BEARER_METHODS.has(s.method) ? null : s;
}

/** A browser extension's own pages (Chrome's and Firefox's schemes). */
const EXTENSION_ORIGIN = /^(chrome|moz)-extension:\/\/[a-z0-9-]+$/i;

/**
 * Blocks cross-site writes: a state-changing request must come from our own origin. Browsers
 * send Origin on every POST/PATCH/DELETE fetch, and Sec-Fetch-Site on every request (refused when
 * `cross-site`, even if a browser or extension left Origin out); SameSite=Lax cookies are the third layer.
 */
export function checkOrigin(request: Request) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
  // The extension's requests come from its own origin with its token; they carry no cookie that counts (currentUser).
  if (bearerToken(request)) return;
  if (request.headers.get("sec-fetch-site") === "cross-site") throw new AccountError("Cross-site request blocked.", 403);
  const origin = request.headers.get("origin");
  if (!origin) return; // Non-browser clients (curl, tests) carry no ambient cookies to abuse.
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!host || new URL(origin).host !== host) throw new AccountError("Cross-site request blocked.", 403);
}

// In-memory sliding windows: one web process (docs/operations/hosting.md), so no shared store is needed.
const windows = new Map<string, number[]>();

/** Counts a hit on `key` and returns 0, or, when `max` hits fell within `windowMs`, the ms to wait. */
function hit(key: string, max: number, windowMs: number): number {
  const now = Date.now();
  const hits = (windows.get(key) ?? []).filter((t) => t > now - windowMs);
  if (hits.length >= max) return hits[0] + windowMs - now;
  hits.push(now);
  windows.set(key, hits);
  if (windows.size > 50_000) windows.clear();
  return 0;
}

/** Throws 429 when `key` was hit `max` times within `windowMs`; otherwise counts this hit. */
export function rateLimit(key: string, max: number, windowMs: number) {
  const waitMs = hit(key, max, windowMs);
  if (waitMs) {
    const wait = Math.ceil(waitMs / 60_000);
    throw new AccountError(errorText("accounts.tooManyAttempts", { minutes: wait }), 429, waitMs);
  }
}

// Replies being streamed right now, per account or guest IP. A slot left open by a stream that
// never finished (a bug, a hung upstream) expires after STREAM_MAX_MS so nobody stays locked out.
const streams = new Map<string, Map<number, number>>();
const STREAM_MAX_MS = 15 * 60_000;
let nextSlot = 0;

/** Takes one of `max` streaming slots for `key`: the function that frees it, or null when all are taken. */
function takeStream(key: string, max: number): (() => void) | null {
  const now = Date.now();
  const open = streams.get(key) ?? new Map<number, number>();
  for (const [id, started] of open) if (started < now - STREAM_MAX_MS) open.delete(id);
  if (open.size >= max) return null;
  const id = nextSlot++;
  open.set(id, now);
  streams.set(key, open);
  return () => {
    open.delete(id);
    if (!open.size && streams.get(key) === open) streams.delete(key);
  };
}

/** Tests only: forget every rate-limit window and streaming slot. */
export function resetRateLimitsForTests() {
  windows.clear();
  streams.clear();
}

/** Requests a minute per account or guest IP on the helper model routes (titles, memory, embeddings, models). */
export const MODEL_ROUTE_PER_MINUTE = 300;

/** Desktop web searches through our search server, per account or guest network: deep research makes a dozen at most. */
export const SEARCHES_PER_MINUTE = 40;
export const SEARCHES_PER_DAY = 400;

/** The reply for a desktop app past its searches (app/api/hosted/v1/search), or null; counts this one. Admins too: it keeps our search server from being blocked. */
export function searchLimit(request: Request, user: Pick<UserRow, "id"> | null): Response | null {
  const key = user ? `u:${user.id}` : `ip:${networkOf(clientOf(request).ip)}`;
  const minute = hit(`search:${key}`, SEARCHES_PER_MINUTE, 60_000);
  if (minute) return tooMany(errorText("limits.searchMinute"), minute);
  const day = hit(`searches:${key}`, SEARCHES_PER_DAY, 86_400_000);
  return day ? tooMany(errorText("limits.searchDay"), day) : null;
}

/**
 * Requests a minute per account or guest IP for tool steps: a chat request whose last message is a tool result,
 * i.e. the model going on with a reply it started (a Code turn makes one per tool call). They don't count as
 * messages; the concurrent-reply and daily limits still apply (owner decision, docs/project/decisions.md).
 */
export const STEP_PER_MINUTE = 120;

/** A 429 with Retry-After (whole seconds, at least 1). */
export function tooMany(error: string, waitMs: number, extra: Record<string, unknown> = {}) {
  return json({ error, rateLimit: true, ...extra }, { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil(waitMs / 1000))) } });
}

/**
 * A JSON response that is never cached. `init.headers` may be a plain object or a `Headers`
 * (needed for several Set-Cookie lines); spreading a `Headers` would silently drop them all.
 */
export function json(data: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
  return Response.json(data, { ...init, headers });
}

export const errorResponse = (e: unknown) => {
  // Next's own signals (e.g. "this route is dynamic" while prerendering) must reach Next.
  unstable_rethrow(e);
  if (e instanceof AccountError) {
    const headers: Record<string, string> = e.retryAfterMs ? { "Retry-After": String(Math.max(1, Math.ceil(e.retryAfterMs / 1000))) } : {};
    return json({ error: e.message }, { status: e.status, headers });
  }
  console.error(e);
  return json({ error: errorText("server.unexpected") }, { status: 500 });
};

export async function body<T = Record<string, unknown>>(request: Request): Promise<T> {
  try {
    const data = (await request.json()) as unknown;
    return (data && typeof data === "object" ? data : {}) as T;
  } catch {
    return {} as T;
  }
}

/**
 * A body of at most `maxBytes`, read as it arrives: past that it stops reading and answers 413 with `tooBig`, so a
 * huge body is never held in memory. Works without Content-Length too (NeuralGTR Desktop forwards bodies as a stream).
 */
export async function limitedBytes(request: Request, maxBytes: number, tooBig: string): Promise<Buffer> {
  if (Number(request.headers.get("content-length")) > maxBytes) throw new AccountError(tooBig, 413);
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader)
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new AccountError(tooBig, 413);
      }
      chunks.push(value);
    }
  return Buffer.concat(chunks);
}

/** A JSON body, read with `limitedBytes`. */
export async function limitedBody<T = Record<string, unknown>>(request: Request, maxBytes: number, tooBig: string): Promise<T> {
  const bytes = await limitedBytes(request, maxBytes, tooBig);
  try {
    const data = JSON.parse(bytes.toString("utf8")) as unknown;
    return (data && typeof data === "object" ? data : {}) as T;
  } catch {
    return {} as T;
  }
}

type Ctx = { request: Request; client: Client };
type Authed = Ctx & { user: UserRow; sessionId: string; method: string };

/**
 * Wraps an account route: 404 when accounts are off, 426 for a client too old, origin check, AccountError -> JSON error.
 * `anyOrigin` is only for a route whose body proves everything and that reads no session (the device token trade: a
 * one-time code and its PKCE verifier), which the extension calls from its own origin.
 */
export function handler(fn: (ctx: Ctx) => Promise<Response> | Response, opts: { anyOrigin?: boolean } = {}) {
  return async (request: Request) => {
    try {
      if (accountsMode() === "off") return json({ error: errorText("accounts.off") }, { status: 404 });
      const old = clientTooOld(request.headers.get("user-agent"), MIN_CLIENTS);
      if (old) return json({ error: old, upgrade: true }, { status: 426 });
      if (!opts.anyOrigin) checkOrigin(request);
      return await fn({ request, client: clientOf(request) });
    } catch (e) {
      return errorResponse(e);
    }
  };
}

/**
 * A route for signed-in users (401 otherwise). `cli`: ngtr's own session (`ngtr login`, a Bearer token) may call it too;
 * the browser extension's may not (403).
 */
export function userHandler(fn: (ctx: Authed) => Promise<Response> | Response, opts: { cli?: boolean } = {}) {
  return handler(async (ctx) => {
    const s = await currentUser(ctx.request, { bearer: opts.cli });
    if (!s) throw new AccountError(errorText("accounts.signInFirst"), 401);
    if (BEARER_METHODS.has(s.method) && s.method !== CLI_METHOD) throw new AccountError(errorText("codeSessions.notThisClient"), 403);
    // Turned off for this browser in Settings → Your data: refused here, whatever the page sends.
    const feature = accountRoute(ctx.request.method, new URL(ctx.request.url).pathname);
    if (feature && feature !== "account" && !featuresOf(ctx.request)[feature]) throw new AccountError(featureOffMessage(feature, "browser"), 403);
    return fn({ ...ctx, ...s });
  });
}

/** Same as userHandler, for dynamic routes (`/api/account/sessions/[id]`). */
export function userRoute<P>(fn: (ctx: Authed, params: P) => Promise<Response> | Response, opts: { cli?: boolean } = {}) {
  return (request: Request, { params }: { params: Promise<P> }) =>
    userHandler(async (ctx) => fn(ctx, await params), opts)(request);
}

/**
 * A strong session: signed in with a passkey or the two-step code. Sessions from before sign-in
 * methods were recorded count when the account has two-step verification on, since sign-in asked
 * for its code then too.
 */
export const strongSession = (s: { user: UserRow; method: string }) =>
  STRONG_METHODS.has(s.method) || (!s.method && !!s.user.totp_secret);

type Staff = Authed & {
  staffRole: StaffRole;
  /** Throws 403 unless this staff member has every one of `perms`. */
  require: (...perms: Permission[]) => void;
  /**
   * The account an action is about (404 when there is none). Anything done to a staff account also
   * needs `staff.manage`, so support can't take over an admin's account (lib/accounts/permissions.ts).
   */
  target: (id: string, ...perms: Permission[]) => Promise<UserRow>;
};

const NO_PERMISSION = "Your staff role can't do that.";

/**
 * A route for staff (docs/product/accounts.md#staff-roles), checked on the server for every call:
 * - signed in, staff (`role: admin`), and holding every permission in `perms` for its staff role;
 * - on the product host (`NEURALGTR_SURFACE=app`) and in the desktop app admin routes don't exist (the proxy answers 404
 *   first; this is the second layer);
 * - where a strong admin sign-in is required, a session that signed in with a password alone is refused;
 * - rate limited per staff member.
 * The handler gets `require` for permissions that depend on the request, and `target` for actions on an account.
 */
export function adminHandler(perms: Permission | Permission[], fn: (ctx: Staff) => Promise<Response> | Response) {
  const needed = Array.isArray(perms) ? perms : [perms];
  return userHandler(async (ctx) => {
    const s = await requestSurface();
    if (productOnly(s)) throw new AccountError("Not found.", 404);
    const staffRole = staffRoleOf(ctx.user);
    if (!staffRole) throw new AccountError(errorText("admin.staffOnly"), 403);
    if (adminNeedsMfa(s) && !strongSession(ctx)) throw new AccountError(MFA_FIRST, 403);
    rateLimit(`admin:${ctx.user.id}`, 600, 60_000);
    const require = (...p: Permission[]) => {
      if (!p.every((x) => can(staffRole, x))) throw new AccountError(NO_PERMISSION, 403);
    };
    require(...needed);
    const target = async (id: string, ...p: Permission[]) => {
      const user = await getUser(id);
      if (!user) throw new AccountError(errorText("accounts.noSuchAccount"), 404);
      require(...p.flatMap((x) => permissionsFor(x, staffRoleOf(user) !== null)));
      return user;
    };
    return fn({ ...ctx, staffRole, require, target });
  });
}

/** Same as adminHandler, for dynamic routes (`/api/admin/users/[id]`). */
export function adminRoute<P>(perms: Permission | Permission[], fn: (ctx: Staff, params: P) => Promise<Response> | Response) {
  return (request: Request, { params }: { params: Promise<P> }) =>
    adminHandler(perms, async (ctx) => fn(ctx, await params))(request);
}

export interface Gate {
  user: UserRow | null;
  /** Frees the streaming slot taken for this request (a no-op when none was); safe to call twice. */
  release: () => void;
  /**
   * Adds the model time a reply took (lib/accounts/allowance.ts `modelMs`) to whoever's allowance it counts against
   * and to the site's month. A no-op when nothing is metered (the user's own provider, accounts off).
   */
  charge: (ms: number) => void;
  /** `RateLimit-Policy` / `RateLimit` headers of the allowance, for the reply (empty when none applies). */
  headers: Record<string, string>;
}

const noop = () => {};

const chargeTo = (subject: string | null) => (ms: number) => {
  recordSpend(subject, ms).catch(console.error);
};

/**
 * The first line of every model route (chat, title, memory, embed, transcribe, models): who is
 * asking, or the Response to send instead.
 * - Guests pass unless accounts are `required`. A client older than `NEURALGTR_MIN_CLIENT` gets 426.
 * - With `count` (one chat message), signed-in users are held to their daily limit, and everyone
 *   to the usage allowance, the per-minute and the concurrent-reply limits (Admin -> Settings), keyed by account,
 *   or by network (address, IPv6 /64) for guests. The caller must call `release` when the reply ends and `charge`
 *   with its model time. `hosted: false` (a model on the user's own provider key, docs/product/providers.md) skips
 *   the daily limit and the allowance: their key pays.
 * - With `step` (the request goes on after a tool result), the per-minute limit is STEP_PER_MINUTE on its own
 *   window instead of the message limit; the allowance, daily and concurrent limits are unchanged.
 * - With `meter` (a helper call on our models that isn't a message: NeuralGTR Desktop's titles, memory and search
 *   plans through app/api/hosted), the usage allowance applies and the model time is charged, under the looser
 *   per-minute limit of the other model routes; no daily, message or concurrent-reply limit.
 * - Other model routes get a looser per-minute limit (MODEL_ROUTE_PER_MINUTE).
 * Admins are never limited (their model time still counts toward the site's month). With accounts off there is no
 * database: the default rate limits still apply by IP, and nothing is metered.
 */
export async function gate(
  request: Request,
  opts: { count?: boolean; meter?: boolean; hosted?: boolean; step?: boolean } = {},
): Promise<Gate | Response> {
  const mode = accountsMode();
  const old = clientTooOld(request.headers.get("user-agent"), MIN_CLIENTS);
  if (old) return json({ error: old, upgrade: true }, { status: 426 });
  let user: UserRow | null = null;
  if (mode !== "off") {
    // The extension's side panel chats signed out from its own origin with no cookies (credentials: "omit"), so there is
    // no sign-in to spend. A web page can't claim an extension's origin, so other sites still can't use a guest's
    // allowance from a visitor's browser.
    try {
      if (sessionTokens(request).length || !EXTENSION_ORIGIN.test(request.headers.get("origin") ?? "")) checkOrigin(request);
    } catch (e) {
      return errorResponse(e);
    }
    const s = await currentUser(request, { bearer: true });
    // An extension whose session ended signs in again rather than chatting on as a guest.
    if (!s && bearerToken(request)) return json({ error: errorText("accounts.extensionSignInEnded"), signIn: true }, { status: 401 });
    if (!s && mode === "required") return json({ error: errorText("accounts.signInRequired"), signIn: true }, { status: 401 });
    user = s?.user ?? null;
  }
  const metered = (!!opts.count || !!opts.meter) && opts.hosted !== false && mode !== "off";
  if (user?.role === "admin") return { user, release: noop, charge: metered ? chargeTo(null) : noop, headers: {} };
  if (user && metered && opts.count) {
    const limit = await limitFor(user);
    if (limit !== null && (await requestsToday(user.id)) >= limit) {
      return json(
        { error: errorText("limits.dailyRequests", { limit }), limit: true },
        { status: 429 },
      );
    }
  }
  // Accounts off: no database to read settings from, so the defaults apply.
  const settings = mode === "off" ? DEFAULT_SETTINGS : await getSettings();
  const network = networkOf(clientOf(request).ip);
  const key = user ? `u:${user.id}` : `ip:${network}`;
  if (!opts.count && !metered) {
    const wait = hit(`model:${key}`, MODEL_ROUTE_PER_MINUTE, 60_000);
    return wait ? tooMany(errorText("limits.slowDown"), wait) : { user, release: noop, charge: noop, headers: {} };
  }
  let charge: (ms: number) => void = noop;
  let headers: Record<string, string> = {};
  if (metered) {
    const subject = user ? accountSubject(user.id) : guestSubject(network);
    const now = Date.now();
    const site = await siteMonth(settings, now);
    if (site && site.usedMs >= site.limitMs * (user ? 1 : GUEST_SITE_SHARE)) {
      return json(
        {
          error: user
            ? errorText("limits.siteCapacity", { until: untilText(monthEnd(now), now) })
            : errorText("limits.siteCapacityGuest"),
          limit: true,
          allowance: "site",
          resetsAt: monthEnd(now),
          ...(user ? {} : { signIn: true }),
        },
        { status: 429 },
      );
    }
    const status = await allowanceStatus(subject, !user, settings, now);
    headers = rateLimitHeaders(status, now);
    const full = blockingMeter(status);
    if (full) {
      const at = full.meter.resetsAt ?? now;
      return json(
        {
          error: errorText("limits.allowance", {
            which: full.which === "week" ? "week" : user ? "session" : "guest",
            until: untilText(at, now),
            who: user ? "account" : "guest",
          }),
          limit: true,
          allowance: full.which,
          resetsAt: at,
          ...(user ? {} : { signIn: true }),
        },
        { status: 429, headers: { ...headers, "Retry-After": String(Math.max(1, Math.ceil((at - now) / 1000))) } },
      );
    }
    charge = chargeTo(subject);
  }
  if (!opts.count) {
    const wait = hit(`model:${key}`, MODEL_ROUTE_PER_MINUTE, 60_000);
    return wait ? tooMany(errorText("limits.slowDown"), wait) : { user, release: noop, charge, headers };
  }
  let release = noop;
  if (settings.concurrent > 0) {
    const slot = takeStream(key, settings.concurrent);
    if (!slot) {
      const n = settings.concurrent;
      return tooMany(`Wait for your other ${n === 1 ? "reply" : `${n} replies`} to finish first.`, 5_000, { concurrent: true });
    }
    release = slot;
  }
  if (opts.step) {
    const wait = hit(`step:${key}`, STEP_PER_MINUTE, 60_000);
    if (wait) {
      release();
      return tooMany(errorText("limits.toolSteps"), wait);
    }
  } else if (settings.perMinute > 0) {
    const wait = hit(`chat:${key}`, settings.perMinute, 60_000);
    if (wait) {
      release();
      const secs = Math.max(1, Math.ceil(wait / 1000));
      return tooMany(`You're sending messages quickly. Try again in ${secs} second${secs === 1 ? "" : "s"}.`, wait);
    }
  }
  return { user, release, charge, headers };
}
