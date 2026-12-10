import "server-only";

/**
 * Signing in, signing up and connecting a Google account (docs/product/accounts.md#google-sign-in).
 *
 * OpenID Connect, server flow, straight HTTP with no SDK: a random `state` (kept in an httpOnly cookie and in
 * `oauth_states`), a `nonce`, PKCE (S256) and the authorization code. The code is traded server-to-server with the
 * client secret over HTTPS, so per Google's own documentation the `id_token` in that reply can be read without
 * checking its signature; `iss`, `aud`, `exp` and `nonce` are still checked. No Google tokens are kept.
 *
 * The link is keyed on Google's stable `sub`, never on the email. An unknown `sub` whose verified email belongs to an
 * existing account is **not** linked on its own: that would let a Google account with someone's address take over
 * their NeuralGTR account. They sign in normally and connect Google in Settings → Security.
 */

import { LEGAL_VERSION } from "@/lib/legal";
import { normalizeEmail } from "@/lib/accounts/validate";
import { requestSurface } from "@/lib/server/request-surface";

import { assertCanSignIn, markReauthenticated, mfaChallenge, secureSessions, startSession } from "./auth";
import { AccountError, audit, type Client, getSettings, hasPassword, type UserRow } from "./core";
import { newToken, sha256 } from "./crypto";
import { get, run } from "./db";
import { createUser, getUser, getUserByEmail, requireReauth } from "./users";

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
/** Google's `iss` has been both forms (with and without the scheme) since its discovery document changed. */
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
/** How long a round trip may take: the cookie and the row last this long too. */
export const GOOGLE_STATE_MINUTES = 10;
const TOKEN_TIMEOUT_MS = 10_000;
/** How a Google sign-in is recorded: the session's method and the audit detail. */
export const GOOGLE_METHOD = "google";

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
}

/**
 * A failure the sign-in page can name. `code` goes in `?google_error=` and is looked up in the catalog, so no
 * server text is reflected into the page.
 */
export class GoogleError extends AccountError {
  readonly code: string;
  constructor(code: string, message: string, status = 400) {
    super(message, status);
    this.code = code;
  }
}

/** `NEURALGTR_GOOGLE_CLIENT_ID` and `NEURALGTR_GOOGLE_CLIENT_SECRET`, or null when Google is off. */
export function googleConfig(): GoogleConfig | null {
  const clientId = process.env.NEURALGTR_GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.NEURALGTR_GOOGLE_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export const googleEnabled = (): boolean => !!googleConfig();

/**
 * Where Google sends the browser back: this site's `/api/auth/google/callback`. Behind a proxy the public host comes
 * from `X-Forwarded-Host`/`X-Forwarded-Proto` (the same entries the rest of the app trusts). One URI per host the app
 * runs on is registered in the Google Cloud console.
 */
export function googleRedirectUri(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host")?.split(",")[0].trim() || request.headers.get("host") || url.host;
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  const https = proto === "https" || url.protocol === "https:";
  return `${https ? "https" : "http"}://${host}/api/auth/google/callback`;
}

export type GooglePurpose = "signin" | "signup" | "link" | "reauth";

/** The one-time state of a round trip, as `oauth_states` stores it. */
export interface OAuthState {
  id: string;
  purpose: GooglePurpose;
  user_id: string | null;
  nonce: string;
  verifier: string;
  next: string;
  invite: string;
  accept_terms: number;
  created_at: number;
  expires_at: number;
}

export interface GoogleClaims {
  /** Google's stable id for the account (never reused), up to 255 ASCII characters. */
  sub: string;
  email: string;
  name: string;
}

/**
 * Starts a round trip: saves the one-time state and returns Google's authorize URL plus the cookie token that names
 * the row (the caller sets it as `ngtr_google`, 10 minutes). `link` and `reauth` need the signed-in `userId`.
 */
export async function startGoogle(
  purpose: GooglePurpose,
  opts: { userId?: string; next?: string; invite?: string; acceptTerms?: boolean },
  request: Request,
): Promise<{ url: string; token: string }> {
  const config = googleConfig();
  if (!config) throw new GoogleError("off", "Google sign-in is off on this server.", 404);
  const token = newToken();
  const nonce = newToken();
  const verifier = newToken();
  const now = Date.now();
  await run("DELETE FROM oauth_states WHERE expires_at < ?", now);
  await run(
    `INSERT INTO oauth_states (id, purpose, user_id, nonce, verifier, next, invite, accept_terms, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    sha256(token),
    purpose,
    opts.userId ?? null,
    nonce,
    verifier,
    opts.next ?? "",
    opts.invite ?? "",
    opts.acceptTerms ? 1 : 0,
    now,
    now + GOOGLE_STATE_MINUTES * 60_000,
  );
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: googleRedirectUri(request),
    response_type: "code",
    scope: "openid email profile",
    state: token,
    nonce,
    code_challenge: sha256(verifier),
    code_challenge_method: "S256",
    prompt: purpose === "reauth" ? "login" : "select_account",
  });
  return { url: `${AUTH_ENDPOINT}?${params.toString()}`, token };
}

/** The `id_token`'s claims, without a signature check (the code came back over our own server-to-server call). */
function decodeIdToken(idToken: unknown): Record<string, unknown> {
  if (typeof idToken !== "string") throw new GoogleError("failed", "Google didn't confirm the sign-in. Try again.", 502);
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new GoogleError("failed", "Google didn't confirm the sign-in. Try again.", 502);
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    throw new GoogleError("failed", "Google didn't confirm the sign-in. Try again.", 502);
  }
}

function verifyClaims(payload: Record<string, unknown>, clientId: string, nonce: string): GoogleClaims {
  const bad = () => new GoogleError("failed", "Google's answer didn't check out. Try again.", 401);
  const iss = typeof payload.iss === "string" ? payload.iss : "";
  const aud = Array.isArray(payload.aud) ? payload.aud.map(String) : [String(payload.aud ?? "")];
  const exp = Number(payload.exp);
  if (!ISSUERS.has(iss) || !aud.includes(clientId)) throw bad();
  if (!Number.isFinite(exp) || exp * 1000 <= Date.now()) throw bad();
  if (payload.nonce !== nonce) throw bad();
  if (payload.email_verified !== true) throw new GoogleError("unverified", "Google says that email address isn't verified.", 403);
  const sub = typeof payload.sub === "string" ? payload.sub : "";
  const email = normalizeEmail(payload.email);
  if (!sub || sub.length > 255 || !email) throw bad();
  return { sub, email, name: typeof payload.name === "string" ? payload.name : "" };
}

/**
 * Finishes a round trip: checks the cookie against `state`, takes (and deletes, so it works once) the state row, trades
 * the code with Google and checks the claims. The token request goes to a fixed Google host, so it needs no SSRF guard.
 */
export async function finishGoogle(
  stateParam: string | null,
  cookieToken: string | undefined,
  code: string | null,
  request: Request,
): Promise<{ state: OAuthState; claims: GoogleClaims }> {
  const config = googleConfig();
  if (!config) throw new GoogleError("off", "Google sign-in is off on this server.", 404);
  if (!stateParam || !cookieToken || stateParam !== cookieToken) {
    throw new GoogleError("expired", "That Google sign-in expired. Start again.", 400);
  }
  // DELETE ... RETURNING reads and removes it in one step, so a state works only once.
  const state = await get<OAuthState>("DELETE FROM oauth_states WHERE id = ? RETURNING *", sha256(cookieToken));
  if (!state || state.expires_at < Date.now()) throw new GoogleError("expired", "That Google sign-in expired. Start again.", 400);
  if (!code) throw new GoogleError("failed", "Google didn't confirm the sign-in. Try again.", 400);
  let res: Response | null = null;
  try {
    res = await fetch(TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: googleRedirectUri(request),
        grant_type: "authorization_code",
        code_verifier: state.verifier,
      }),
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
  } catch {
    res = null;
  }
  if (!res?.ok) throw new GoogleError("failed", "Google didn't confirm the sign-in. Try again.", 502);
  const data = (await res.json().catch(() => ({}))) as { id_token?: unknown };
  return { state, claims: verifyClaims(decodeIdToken(data.id_token), config.clientId, state.nonce) };
}

export type GoogleOutcome =
  | { kind: "session"; token: string; user: UserRow; next: string }
  | { kind: "mfa"; token: string; user: UserRow; next: string }
  | { kind: "linked"; userId: string; next: string; sessionId: string }
  | { kind: "reauth"; userId: string; next: string }
  /** No account yet: the browser shows the "Create an account with Google?" step, which starts a sign-up round trip. */
  | { kind: "create"; next: string };

/**
 * What a finished round trip does, after the claims checked out (docs/product/accounts.md#sign-in-rules).
 * - A known `sub` signs in that account (two-step still applies), whatever the round trip was for.
 * - An unknown `sub` whose email is an existing account is refused, never linked: sign in first, then connect.
 * - An unknown `sub` with no account is created only from the sign-up step, with the Terms agreed.
 * `session` is the browser's session when it has one: a link or re-auth must be for that same account.
 */
export async function completeGoogle(
  state: OAuthState,
  claims: GoogleClaims,
  client: Client,
  session?: { userId: string; sessionId: string },
): Promise<GoogleOutcome> {
  const next = state.next;
  if (state.purpose === "link") {
    if (!state.user_id || session?.userId !== state.user_id) {
      throw new GoogleError("expired", "That Google sign-in expired. Start again.", 400);
    }
    await linkGoogle(claims, state.user_id, client);
    return { kind: "linked", userId: state.user_id, next, sessionId: session.sessionId };
  }
  if (state.purpose === "reauth") {
    if (!state.user_id || session?.userId !== state.user_id) {
      throw new GoogleError("expired", "That Google sign-in expired. Start again.", 400);
    }
    const identity = await get<{ user_id: string }>(
      "SELECT user_id FROM user_identities WHERE provider = 'google' AND subject = ?",
      claims.sub,
    );
    if (!identity || identity.user_id !== state.user_id) {
      throw new GoogleError("not_connected", "That Google account isn't connected to this account.", 403);
    }
    await markReauthenticated(session.sessionId);
    return { kind: "reauth", userId: state.user_id, next };
  }

  const identity = await get<{ user_id: string }>(
    "SELECT user_id FROM user_identities WHERE provider = 'google' AND subject = ?",
    claims.sub,
  );
  if (identity) {
    const user = await getUser(identity.user_id);
    if (!user) throw new GoogleError("failed", "That account no longer exists.", 401);
    try {
      await assertCanSignIn(user, client, "google");
    } catch (e) {
      throw e instanceof AccountError ? new GoogleError("blocked", e.message, e.status) : e;
    }
    await run("UPDATE user_identities SET email = ?, last_used_at = ? WHERE provider = 'google' AND subject = ?", claims.email, Date.now(), claims.sub);
    if (user.totp_secret) return { kind: "mfa", token: await mfaChallenge(user.id, client), user, next };
    return { kind: "session", token: await startSession(user, client, GOOGLE_METHOD), user, next };
  }

  // Never link by email on its own (account takeover): the owner signs in, then connects Google in Settings → Security.
  if (await getUserByEmail(claims.email)) {
    throw new GoogleError(
      "email_exists",
      "An account with this email exists. Sign in with your password, then connect Google in Settings → Security.",
      409,
    );
  }

  const mode = (await getSettings()).signup;
  if (mode === "closed") throw new GoogleError("closed", "Sign-up is closed on this server. Ask an admin for an account.", 403);
  if (state.purpose === "signin") return { kind: "create", next };
  if (!state.accept_terms) throw new GoogleError("terms", "Confirm you're 18 or older and agree to the Terms of Service and Privacy Policy to create an account.", 400);
  if (mode === "invite" && !state.invite) {
    throw new GoogleError("invite", "Sign-up needs an invite code. Create your account with one on the sign-up page.", 403);
  }
  let user: UserRow;
  try {
    user = await createUser(
      { email: claims.email, name: claims.name, invite: state.invite, termsVersion: LEGAL_VERSION, method: GOOGLE_METHOD, emailVerified: true },
      client,
    );
  } catch (e) {
    throw e instanceof AccountError ? new GoogleError(e.status === 409 ? "email_exists" : "failed", e.message, e.status) : e;
  }
  await insertIdentity(claims, user.id);
  return { kind: "session", token: await startSession(user, client, GOOGLE_METHOD), user, next };
}

/** Saves the link. The primary key and the one-per-account index make two at once one row. */
async function insertIdentity(claims: GoogleClaims, userId: string): Promise<void> {
  try {
    await run(
      "INSERT INTO user_identities (provider, subject, user_id, email, created_at, last_used_at) VALUES ('google', ?, ?, ?, ?, ?)",
      claims.sub,
      userId,
      claims.email,
      Date.now(),
      Date.now(),
    );
  } catch (e) {
    throw (e as { code?: string })?.code === "23505"
      ? new GoogleError("already_linked", "That Google account is already connected.", 409)
      : e;
  }
}

/** Connects a Google account to a signed-in one (Settings → Security checked the password or a fresh sign-in first). */
export async function linkGoogle(claims: GoogleClaims, userId: string, client: Client): Promise<void> {
  const linked = await get<{ user_id: string }>(
    "SELECT user_id FROM user_identities WHERE provider = 'google' AND subject = ?",
    claims.sub,
  );
  if (linked) {
    throw linked.user_id === userId
      ? new GoogleError("already_linked", "Google is already connected to this account.", 409)
      : new GoogleError("other_linked", "That Google account is connected to another NeuralGTR account.", 409);
  }
  if (await get("SELECT 1 FROM user_identities WHERE provider = 'google' AND user_id = ?", userId)) {
    throw new GoogleError("already_linked", "A Google account is already connected. Disconnect it first.", 409);
  }
  await insertIdentity(claims, userId);
  await audit("account.google_link", { actor: userId, target: userId, ip: client.ip, detail: { email: claims.email } });
}

/** The linked Google account, for Settings → Security (never Google's `sub` in the browser). */
export async function googleLinkFor(
  userId: string,
): Promise<{ email: string; linkedAt: number; lastUsedAt: number | null } | null> {
  const row = await get<{ email: string; created_at: number; last_used_at: number | null }>(
    "SELECT email, created_at, last_used_at FROM user_identities WHERE provider = 'google' AND user_id = ?",
    userId,
  );
  return row ? { email: row.email, linkedAt: row.created_at, lastUsedAt: row.last_used_at } : null;
}

/**
 * Disconnects Google. Needs the password, and is refused when the account has none: a fresh Google sign-in is how a
 * passwordless account confirms its owner, so removing Google would leave it unable to confirm a sensitive change.
 * Other devices are signed out.
 */
export async function unlinkGoogle(
  userId: string,
  password: unknown,
  client: Client,
  keepSession?: string,
): Promise<{ token?: string }> {
  const user = (await getUser(userId))!;
  await requireReauth(user, password, keepSession);
  const identity = await get<{ email: string }>("SELECT email FROM user_identities WHERE provider = 'google' AND user_id = ?", userId);
  if (!identity) throw new GoogleError("not_connected", "Google isn't connected.", 409);
  if (!hasPassword(user)) {
    throw new GoogleError("only_way", "Set a password first, so you can confirm changes after Google is disconnected.", 409);
  }
  await run("DELETE FROM user_identities WHERE provider = 'google' AND user_id = ?", userId);
  await audit("account.google_unlink", { actor: userId, target: userId, ip: client.ip, detail: { email: identity.email } });
  return { token: await secureSessions(userId, keepSession) };
}

/** Google sign-in is a product feature only: the admin console keeps its passkey and two-step sign-in. */
export async function assertGoogleAllowed(): Promise<void> {
  if ((await requestSurface()) === "admin") throw new GoogleError("off", "Not found.", 404);
}
