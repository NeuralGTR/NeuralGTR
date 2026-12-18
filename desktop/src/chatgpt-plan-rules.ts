/**
 * Signing in with a ChatGPT plan (docs/product/providers.md#chatgpt-plan): the rules and the lifecycle, pure and tested.
 * The driver is src/chatgpt-plan.ts.
 *
 * OpenAI documents this for open-source, locally run apps ("Sign in with ChatGPT" plan usage,
 * developers.openai.com/siwc/token-sharing-open-source, read 2026-12-18): OAuth with PKCE and a loopback redirect on
 * 127.0.0.1, a client registered on first sign-in (`dynamic_agent_client`), and the plan's models through the Responses
 * API. Anthropic and Google forbid the same for their consumer plans, so they have nothing here
 * (docs/project/decisions.md, "Sign in with a provider plan").
 */

export const PLAN_FLAG = "NEURALGTR_PLAN_SIGNIN";
export const AUTH_ORIGIN = "https://auth.openai.com";
export const AUTHORIZE_URL = `${AUTH_ORIGIN}/api/accounts/authorize`;
export const TOKEN_URL = `${AUTH_ORIGIN}/api/accounts/oauth/token`;
export const DISCOVERY_URL = `${AUTH_ORIGIN}/.well-known/openid-configuration`;
/** Where plan requests go, and the `resource` every token is asked for. */
export const PLAN_API = "https://api.openai.com/v1";
export const USAGE_URL = "https://chatgpt.com/settings/usage";
export const CALLBACK_PATH = "/auth/callback";
/** The client id to register with; the issued one (`oaiapp_…`) is used from then on. */
export const DYNAMIC_CLIENT = "dynamic_agent_client";
export const APP_NAME = "NeuralGTR";
/** The scope that lets a token use the plan; without it the sign-in holds but no request may be made. */
export const PLAN_SCOPE = "chatgpt.tokens.use.direct";
export const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
/** The connection the plan appears as, in the picker and to the bundled server (an id `normalizeConnection` keeps). */
export const PLAN_CONNECTION = { id: "chatgptplan", kind: "openai", label: "ChatGPT plan", baseUrl: PLAN_API, models: [] as string[] } as const;
/** Refresh this long before the access token runs out. */
export const REFRESH_EARLY_MS = 60_000;

export const planSignInOn = (env: Record<string, string | undefined>): boolean => env[PLAN_FLAG] === "1";

export interface PlanTokens {
  accessToken: string;
  refreshToken: string;
  idToken: string;
  /** When the access token runs out (ms). */
  expiresAt: number;
  scopes: string[];
}

export interface PlanAccount {
  /** The issued client id this sign-in belongs to: refresh and sign-out use it, never `dynamic_agent_client`. */
  clientId: string;
  sub: string;
  email: string;
}

/** What is written down, sealed with the system keychain. */
export interface SavedPlan {
  account: PlanAccount;
  tokens: PlanTokens;
}

export function authorizeUrl(p: { clientId: string | null; hostId: string; port: number; state: string; nonce: string; challenge: string }): string {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: p.clientId ?? DYNAMIC_CLIENT,
    redirect_uri: redirectUri(p.port),
    scope: SCOPES,
    resource: PLAN_API,
    state: p.state,
    nonce: p.nonce,
    code_challenge: p.challenge,
    code_challenge_method: "S256",
    ext_agent_host_id: p.hostId,
  });
  // The app's name only when registering; a sign-in with the issued client leaves it out.
  if (!p.clientId) q.set("agent_name_hint", APP_NAME);
  return `${AUTHORIZE_URL}?${q}`;
}

/** The exact address OpenAI sends the browser back to (127.0.0.1, never `localhost`; only the port changes). */
export const redirectUri = (port: number) => `http://127.0.0.1:${port}${CALLBACK_PATH}`;

/**
 * The browser's return to the loopback port: the code and the client id it was issued for, or why not. A callback
 * whose state isn't ours is refused (another page can't finish someone's sign-in), and so is one naming a client
 * other than the one already registered here.
 */
export function readPlanCallback(url: URL, state: string, savedClient: string | null): { code: string; clientId: string } | { error: string } | null {
  if (url.pathname !== CALLBACK_PATH) return null;
  if (url.searchParams.get("state") !== state) return { error: "planStateMismatch" };
  const error = url.searchParams.get("error");
  if (error) return { error: error === "access_denied" ? "planDeclined" : "planFailed" };
  const code = url.searchParams.get("code");
  if (!code) return { error: "planFailed" };
  const given = url.searchParams.get("client_id");
  if (savedClient && given && given !== savedClient) return { error: "planFailed" };
  const clientId = given ?? savedClient;
  if (!clientId || clientId === DYNAMIC_CLIENT) return { error: "planFailed" };
  return { code, clientId };
}

/** A token endpoint answer, checked, or the error code it gave. */
export function readTokens(json: unknown, now: number, previous?: PlanTokens): PlanTokens | { error: string } {
  const o = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;
  if (typeof o.error === "string") return { error: o.error };
  const access = o.access_token;
  const refresh = o.refresh_token ?? previous?.refreshToken;
  const id = o.id_token ?? previous?.idToken;
  if (typeof access !== "string" || !access || typeof refresh !== "string" || !refresh || typeof id !== "string") return { error: "invalid_response" };
  const expires = typeof o.expires_in === "number" && o.expires_in > 0 ? o.expires_in : 3600;
  const scopes = typeof o.scope === "string" ? o.scope.split(/[\s+]+/).filter(Boolean) : (previous?.scopes ?? []);
  return { accessToken: access, refreshToken: refresh, idToken: id, expiresAt: now + expires * 1000, scopes };
}

/** Token errors after which the sign-in is over and must be done again (OpenAI's list). */
export const TERMINAL_REFRESH = new Set(["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"]);

export const usesPlan = (tokens: Pick<PlanTokens, "scopes">) => tokens.scopes.includes(PLAN_SCOPE);

/** An ID token's claims checked against this sign-in; the reason it fails, or null. The signature is checked apart. */
export function checkClaims(claims: Record<string, unknown>, expected: { clientId: string; nonce: string; now: number }): string | null {
  const aud = claims.aud;
  if (claims.iss !== AUTH_ORIGIN && claims.iss !== `${AUTH_ORIGIN}/`) return "issuer";
  if (!(aud === expected.clientId || (Array.isArray(aud) && aud.includes(expected.clientId)))) return "audience";
  if (typeof claims.exp !== "number" || claims.exp * 1000 < expected.now - 60_000) return "expired";
  if (claims.nonce !== expected.nonce) return "nonce";
  if (typeof claims.sub !== "string" || !claims.sub) return "subject";
  return null;
}

/** The plan's model list (`{ models: [{ slug, display_name, visibility }] }`): the ones meant to be listed. */
export function planModels(json: unknown): { id: string; vision: boolean }[] {
  const list = (json as { models?: unknown } | null)?.models;
  if (!Array.isArray(list)) return [];
  return list
    .filter((m): m is { slug: string; visibility?: string } => !!m && typeof m === "object" && typeof (m as { slug?: unknown }).slug === "string")
    .filter((m) => m.visibility === undefined || m.visibility === "list")
    .map((m) => ({ id: m.slug, vision: true }));
}

/**
 * A plan request's error as a message key (desktop.chatgptPlan): the plan's own codes first (they say what to do), then
 * by status. Never a quiet switch to another way of paying.
 */
export function planErrorKey(status: number, body: string): string | null {
  const code = /"code"\s*:\s*"([a-z0-9_]+)"/.exec(body)?.[1] ?? "";
  if (code === "subscription_sharing_usage_limit_exceeded") return "usageLimit";
  if (code === "subscription_sharing_user_not_eligible") return "notEligible";
  if (code === "subscription_sharing_usage_unavailable" || code === "subscription_sharing_user_unavailable") return "unavailable";
  if (code === "subscription_sharing_invalid_user" || code.startsWith("chatpass_")) return "signInAgain";
  if (status === 401) return "signInAgain";
  if (status === 429) return "usageLimit";
  if (status === 503) return "unavailable";
  return null;
}

// --- The lifecycle --------------------------------------------------------------------------------------------------

export type PlanState =
  | { status: "signed-out"; attempt: number; error: string | null }
  | { status: "waiting"; attempt: number }
  | { status: "signed-in"; attempt: number; account: PlanAccount; tokens: PlanTokens };

export type PlanEvent =
  | { type: "start" }
  | { type: "approved"; attempt: number; account: PlanAccount; tokens: PlanTokens }
  | { type: "failed"; attempt: number; error: string }
  | { type: "cancel" }
  | { type: "refreshed"; from: string; tokens: PlanTokens }
  /** The refresh token stopped working (a terminal refresh error): signed out, with the reason. */
  | { type: "ended"; from: string; error: string }
  | { type: "sign-out" };

export type PlanEffect =
  | { type: "listen"; attempt: number }
  | { type: "stop"; attempt: number }
  | { type: "save" }
  | { type: "clear" }
  | { type: "revoke"; account: PlanAccount; refreshToken: string };

export const startPlan = (saved: SavedPlan | null): PlanState =>
  saved ? { status: "signed-in", attempt: 0, account: saved.account, tokens: saved.tokens } : { status: "signed-out", attempt: 0, error: null };

export function transition(s: PlanState, e: PlanEvent): { state: PlanState; effects: PlanEffect[] } {
  const same = { state: s, effects: [] };
  switch (e.type) {
    case "start": {
      if (s.status === "waiting") return same;
      const attempt = s.attempt + 1;
      // Signing in again while signed in starts over from signed out; the old tokens are revoked.
      const effects: PlanEffect[] = s.status === "signed-in" ? [{ type: "revoke", account: s.account, refreshToken: s.tokens.refreshToken }, { type: "clear" }] : [];
      return { state: { status: "waiting", attempt }, effects: [...effects, { type: "listen", attempt }] };
    }
    case "approved":
      if (s.status !== "waiting" || e.attempt !== s.attempt) return same;
      return { state: { status: "signed-in", attempt: s.attempt, account: e.account, tokens: e.tokens }, effects: [{ type: "stop", attempt: s.attempt }, { type: "save" }] };
    case "failed":
      if (s.status !== "waiting" || e.attempt !== s.attempt) return same;
      return { state: { status: "signed-out", attempt: s.attempt, error: e.error }, effects: [{ type: "stop", attempt: s.attempt }] };
    case "cancel":
      if (s.status !== "waiting") return same;
      return { state: { status: "signed-out", attempt: s.attempt, error: null }, effects: [{ type: "stop", attempt: s.attempt }] };
    case "refreshed":
      // A refresh that finished after a sign-out or another refresh is stale.
      if (s.status !== "signed-in" || s.tokens.refreshToken !== e.from) return same;
      return { state: { ...s, tokens: e.tokens }, effects: [{ type: "save" }] };
    case "ended":
      if (s.status !== "signed-in" || s.tokens.refreshToken !== e.from) return same;
      return { state: { status: "signed-out", attempt: s.attempt, error: e.error }, effects: [{ type: "clear" }] };
    case "sign-out":
      if (s.status === "waiting") return { state: { status: "signed-out", attempt: s.attempt, error: null }, effects: [{ type: "stop", attempt: s.attempt }] };
      if (s.status !== "signed-in") return same;
      return { state: { status: "signed-out", attempt: s.attempt, error: null }, effects: [{ type: "revoke", account: s.account, refreshToken: s.tokens.refreshToken }, { type: "clear" }] };
  }
}

/** What the page sees: never a token. */
export interface PlanView {
  available: boolean;
  status: PlanState["status"];
  email: string;
  /** Signed in, and the token may use the plan (the plan-usage scope was granted). */
  planUsage: boolean;
  /** The one-time notice that chats now use the plan has been shown. */
  welcomed: boolean;
  error: string | null;
  usageUrl: string;
}

export function viewOf(s: PlanState, available: boolean, welcomed: boolean): PlanView {
  return {
    available,
    status: s.status,
    email: s.status === "signed-in" ? s.account.email : "",
    planUsage: s.status === "signed-in" && usesPlan(s.tokens),
    welcomed,
    error: s.status === "signed-out" ? s.error : null,
    usageUrl: USAGE_URL,
  };
}

/** The plan's connection is offered to the bundled server only while it can be used. */
export const planConnectionOn = (s: PlanState, available: boolean): boolean => available && s.status === "signed-in" && usesPlan(s.tokens);
