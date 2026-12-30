/**
 * Signing in with a ChatGPT plan (docs/product/providers.md#chatgpt-plan): the driver of the machine in
 * src/chatgpt-plan-rules.ts.
 *
 * Like the account sign-in (src/account.ts): a loopback listener on 127.0.0.1 and a port the system picks, OpenAI's
 * sign-in page in the person's browser with PKCE, a state and a nonce, and the code traded here for tokens. The ID
 * token is checked against OpenAI's published keys. The tokens are sealed with the system keychain, refreshed here
 * before they run out, revoked on sign-out, and never reach the window or the bundled server: the bundled server asks
 * for the plan's models and replies through the account relay, and this file makes those requests with the token.
 */

import { createHash, createPublicKey, randomBytes, randomUUID, verify, type JsonWebKeyInput } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";

import { BrowserWindow, app, ipcMain, net, shell } from "./app-host/system.js";

import type { ResolvedConnection } from "@/lib/models/providers";
import { responsesChat } from "@/lib/server/providers/responses";
import type { ChatBody } from "@/lib/server/providers/shared";

import {
  DISCOVERY_URL,
  PLAN_API,
  PLAN_CONNECTION,
  REFRESH_EARLY_MS,
  TERMINAL_REFRESH,
  TOKEN_URL,
  USAGE_URL,
  authorizeUrl,
  checkClaims,
  planConnectionOn,
  planErrorKey,
  planModels,
  readPlanCallback,
  readTokens,
  redirectUri,
  startPlan,
  transition,
  usesPlan,
  viewOf,
  type PlanAccount,
  type PlanEffect,
  type PlanEvent,
  type PlanState,
  type PlanTokens,
  type SavedPlan,
} from "./chatgpt-plan-rules.js";
import { fromApp } from "./code/host.js";
import { appLocale } from "./app-locale.js";
import { translator } from "./i18n.js";
import { keychainAvailable, readSealed, writeSealed } from "./keychain.js";
import { isAppUrl } from "./policy.js";

const t = translator("desktop.chatgptPlan", appLocale);

const WAIT_MS = 10 * 60_000;
const REQUEST_TIMEOUT = 15_000;

const planFile = () => path.join(app.getPath("userData"), "chatgpt-plan.bin");
/** Not secret: this computer's host id, the client OpenAI registered for the app, and whether the notice was shown. */
const hostFile = () => path.join(app.getPath("userData"), "chatgpt-plan-host.json");

interface HostInfo {
  hostId: string;
  clientId: string | null;
  welcomed: boolean;
}

let state: PlanState = startPlan(null);
let host: HostInfo = { hostId: "", clientId: null, welcomed: false };

function readHost(): HostInfo {
  try {
    const h = JSON.parse(readFileSync(hostFile(), "utf8")) as Partial<HostInfo>;
    if (typeof h.hostId === "string" && h.hostId.startsWith("urn:uuid:")) {
      return { hostId: h.hostId, clientId: typeof h.clientId === "string" ? h.clientId : null, welcomed: h.welcomed === true };
    }
  } catch {
    // none yet
  }
  // One opaque id per computer, kept from the first sign-in on (OpenAI's `ext_agent_host_id`).
  return { hostId: `urn:uuid:${randomUUID()}`, clientId: null, welcomed: false };
}

function saveHost(): void {
  try {
    writeFileSync(hostFile(), JSON.stringify(host), { mode: 0o600 });
  } catch {
    // Kept for this launch.
  }
}

const view = () => viewOf(state, host.welcomed);

function broadcast(): void {
  for (const w of BrowserWindow.getAllWindows()) if (isAppUrl(w.webContents.getURL())) w.webContents.send("plan:changed", view());
}

function dispatch(ev: PlanEvent): void {
  const r = transition(state, ev);
  if (r.state === state) return;
  state = r.state;
  for (const e of r.effects) run(e);
  broadcast();
}

// --- Talking to OpenAI's sign-in -----------------------------------------------------------------------------------

async function postForm(url: string, form: Record<string, string>): Promise<Response> {
  return net.fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT),
  });
}

let discovery: Promise<{ jwks_uri?: string; revocation_endpoint?: string }> | null = null;
const discover = () =>
  (discovery ??= net
    .fetch(DISCOVERY_URL, { signal: AbortSignal.timeout(REQUEST_TIMEOUT) })
    .then((r) => (r.ok ? (r.json() as Promise<{ jwks_uri?: string; revocation_endpoint?: string }>) : Promise.reject(new Error(String(r.status)))))
    .catch((e: unknown) => {
      discovery = null;
      throw e;
    }));

/** Only OpenAI's own sign-in host may be named by its discovery document. */
const onAuthHost = (u: string | undefined): u is string => !!u && new URL(u).origin === new URL(DISCOVERY_URL).origin;

/** The ID token's claims once its signature checks out against OpenAI's published keys; null when it doesn't. */
async function verifiedClaims(idToken: string): Promise<Record<string, unknown> | null> {
  const [h, p, sig] = idToken.split(".");
  if (!h || !p || !sig) return null;
  try {
    const header = JSON.parse(Buffer.from(h, "base64url").toString("utf8")) as { alg?: string; kid?: string };
    const { jwks_uri } = await discover();
    if (!onAuthHost(jwks_uri)) return null;
    const res = await net.fetch(jwks_uri, { signal: AbortSignal.timeout(REQUEST_TIMEOUT) });
    if (!res.ok) return null;
    const keys = ((await res.json()) as { keys?: (JsonWebKeyInput["key"] & { kid?: string })[] }).keys ?? [];
    const jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const key = createPublicKey({ key: jwk, format: "jwk" });
    const data = Buffer.from(`${h}.${p}`);
    const signature = Buffer.from(sig, "base64url");
    const ok =
      header.alg === "RS256" ? verify("sha256", data, key, signature)
      : header.alg === "ES256" ? verify("sha256", data, { key, dsaEncoding: "ieee-p1363" }, signature)
      : false;
    return ok ? (JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// --- Signing in ----------------------------------------------------------------------------------------------------

let listening: { attempt: number; server: Server; timer: ReturnType<typeof setTimeout>; url: string } | null = null;

function stopListening(attempt?: number): void {
  if (!listening || (attempt !== undefined && listening.attempt !== attempt)) return;
  clearTimeout(listening.timer);
  listening.server.close();
  listening = null;
}

function donePage(ok: boolean, text: string): string {
  const title = ok ? t("pageSignedIn") : t("pageNotSignedIn");
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NeuralGTR</title>
<style>:root{color-scheme:light dark;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}body{margin:0;min-height:100vh;display:grid;place-items:center;background:Canvas;color:CanvasText}
main{max-width:22rem;padding:2rem;text-align:center}h1{font-size:1.25rem;margin:0 0 .5rem}p{margin:0;opacity:.7;line-height:1.5}</style>
<main><h1>${title}</h1><p>${text}</p></main>`;
}

async function redeem(code: string, clientId: string, verifier: string, port: number, nonce: string): Promise<{ account: PlanAccount; tokens: PlanTokens } | { error: string }> {
  try {
    const res = await postForm(TOKEN_URL, { grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: redirectUri(port), resource: PLAN_API });
    const tokens = readTokens(await res.json().catch(() => null), Date.now());
    // Which step failed goes to the log (Help → Troubleshooting), never a code or token: the page can only say "try again".
    if ("error" in tokens) {
      console.warn(`ChatGPT plan sign-in: the token exchange answered ${res.status} (${tokens.error})`);
      // OpenAI refuses the code of an account whose plan or workspace can't be used in other apps (ChatGPT Free).
      return { error: tokens.error === "invalid_grant" ? "planRefused" : "planFailed" };
    }
    const claims = await verifiedClaims(tokens.idToken);
    if (!claims) {
      console.warn("ChatGPT plan sign-in: the ID token's signature didn't check out");
      return { error: "planFailed" };
    }
    const wrong = checkClaims(claims, { clientId, nonce, now: Date.now() });
    if (wrong) {
      console.warn(`ChatGPT plan sign-in: the ID token's ${wrong} didn't match`);
      return { error: "planFailed" };
    }
    return { account: { clientId, sub: String(claims.sub), email: typeof claims.email === "string" ? claims.email : "" }, tokens };
  } catch (e) {
    console.warn(`ChatGPT plan sign-in: OpenAI didn't answer (${e instanceof Error ? e.name : "error"})`);
    return { error: "planUnreachable" };
  }
}

/** Without the page there is nothing to wait for. */
function openPage(attempt: number, url: string): void {
  shell.openExternal(url).catch(() => dispatch({ type: "failed", attempt, error: "planFailed" }));
}

function listen(attempt: number): void {
  stopListening();
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const nonce = randomBytes(24).toString("base64url");
  const secret = randomBytes(24).toString("base64url");
  let used = false;
  const http = createServer((req, res) => {
    const reply = (status: number, html: string) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
      res.end(html);
    };
    const got = req.method === "GET" && !used ? readPlanCallback(new URL(req.url ?? "/", "http://127.0.0.1"), secret, host.clientId) : null;
    if (!got) return reply(404, donePage(false, t("pageNotPart")));
    used = true;
    if ("error" in got) {
      reply(200, donePage(false, t("pageClose")));
      return dispatch({ type: "failed", attempt, error: got.error });
    }
    const port = (http.address() as { port: number }).port;
    // The client OpenAI registered for the app is kept as soon as it arrives, for every later sign-in and refresh,
    // even when this exchange fails: OpenAI's recovery from a refused code is a new sign-in with the issued id.
    if (host.clientId !== got.clientId) {
      host = { ...host, clientId: got.clientId };
      saveHost();
    }
    void redeem(got.code, got.clientId, verifier, port, nonce).then((r) => {
      if ("error" in r) {
        reply(200, donePage(false, r.error === "planRefused" ? t("pageRefused") : t("pageTryAgain")));
        return dispatch({ type: "failed", attempt, error: r.error });
      }
      reply(200, donePage(true, t("pageDone")));
      dispatch({ type: "approved", attempt, account: r.account, tokens: r.tokens });
    });
  });
  http.on("error", () => dispatch({ type: "failed", attempt, error: "planFailed" }));
  // Loopback only (OpenAI asks for 127.0.0.1, never `localhost`), on a port the system picks.
  http.listen(0, "127.0.0.1", () => {
    const address = http.address();
    if (!address || typeof address === "string") return dispatch({ type: "failed", attempt, error: "planFailed" });
    const url = authorizeUrl({ clientId: host.clientId, hostId: host.hostId, port: address.port, state: secret, nonce, challenge });
    const timer = setTimeout(() => dispatch({ type: "failed", attempt, error: "planTimedOut" }), WAIT_MS);
    listening = { attempt, server: http, timer, url };
    openPage(attempt, url);
  });
}

async function revoke(account: PlanAccount, refreshToken: string): Promise<void> {
  // Tried a few times; the tokens here are cleared whatever happens, and ChatGPT's settings can disconnect the app too.
  for (let i = 0; i < 3; i++) {
    try {
      const { revocation_endpoint } = await discover();
      if (!onAuthHost(revocation_endpoint)) return;
      const res = await postForm(revocation_endpoint, { token: refreshToken, token_type_hint: "refresh_token", client_id: account.clientId });
      if (res.status < 500) return;
    } catch {
      // try again
    }
    await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
  }
}

function run(e: PlanEffect): void {
  switch (e.type) {
    case "listen":
      return listen(e.attempt);
    case "stop":
      return stopListening(e.attempt);
    case "save":
      if (state.status !== "signed-in" || !keychainAvailable()) return;
      // On failure: signed in for this launch only.
      void writeSealed(planFile(), JSON.stringify({ account: state.account, tokens: state.tokens } satisfies SavedPlan)).catch(() => undefined);
      return;
    case "clear":
      void writeSealed(planFile(), null).catch(() => undefined);
      return;
    case "revoke":
      void revoke(e.account, e.refreshToken);
      return;
  }
}

// --- Using the plan ------------------------------------------------------------------------------------------------

/** One refresh at a time: the refresh token rotates, so a second one in flight would use a spent token. */
let refreshing: Promise<string | null> | null = null;

async function refresh(): Promise<string | null> {
  if (state.status !== "signed-in") return null;
  const { account, tokens } = state;
  try {
    const res = await postForm(TOKEN_URL, { grant_type: "refresh_token", client_id: account.clientId, refresh_token: tokens.refreshToken, resource: PLAN_API });
    const next = readTokens(await res.json().catch(() => null), Date.now(), tokens);
    if ("error" in next) {
      if (TERMINAL_REFRESH.has(next.error)) dispatch({ type: "ended", from: tokens.refreshToken, error: "planExpired" });
      return null;
    }
    dispatch({ type: "refreshed", from: tokens.refreshToken, tokens: next });
    return next.accessToken;
  } catch {
    return null;
  }
}

/** A usable access token, refreshed when it is about to run out (or `force`d after a 401); null when there is none. */
async function accessToken(force = false): Promise<string | null> {
  if (state.status !== "signed-in" || !usesPlan(state.tokens)) return null;
  if (!force && state.tokens.expiresAt - REFRESH_EARLY_MS > Date.now()) return state.tokens.accessToken;
  refreshing ??= refresh().finally(() => (refreshing = null));
  return refreshing;
}

/** The plan's refusals in words (planErrorKey's keys, and the relay's own). */
function words(key: string): string {
  switch (key) {
    case "usageLimit":
      return t("usageLimit", { url: USAGE_URL });
    case "notEligible":
      return t("notEligible");
    case "unavailable":
      return t("unavailable");
    case "notAvailable":
      return t("notAvailable");
    default:
      return t("signInAgain");
  }
}

const fail = (key: string, status: number) => Response.json({ error: words(key) }, { status });

/** The plan's own errors in words (Manage usage for a limit), never a quiet switch to a key. */
function refusal(status: number, body: string): Response | null {
  const key = planErrorKey(status, body);
  return key ? fail(key, status === 429 ? 429 : status >= 500 ? 502 : 400) : null;
}

const connection = (token: string): ResolvedConnection => ({ ...PLAN_CONNECTION, models: [], key: token, headers: {}, where: "device" });

/** The plan's connection for the bundled server's list (no token), or null while it can't be used. */
export const planConnection = () => (planConnectionOn(state) ? { ...PLAN_CONNECTION, label: t("label") } : null);
export const isPlanConnection = (id: unknown) => id === PLAN_CONNECTION.id;

/** One relay request for the plan's connection (src/account.ts relayRequest): the models, or a chat. */
export async function planRelay(req: { op?: unknown; model?: unknown; body?: unknown }, signal: AbortSignal): Promise<Response> {
  let token = await accessToken();
  if (!token) return fail("signInAgain", 400);
  if (req.op === "models") {
    const list = async (bearer: string) => net.fetch(`${PLAN_API}/models`, { headers: { authorization: `Bearer ${bearer}` }, signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT)]) });
    let res = await list(token);
    if (res.status === 401 && (token = await accessToken(true))) res = await list(token);
    if (!res.ok) return refusal(res.status, await res.text()) ?? fail("unavailable", 502);
    return Response.json({ models: planModels(await res.json()) });
  }
  if (req.op !== "chat" || typeof req.model !== "string" || !req.body || typeof req.body !== "object") return fail("notAvailable", 400);
  // A 401 stays a 401 here, so an expired token can be refreshed and the request sent once more.
  const send = (bearer: string) => responsesChat(connection(bearer), req.model as string, req.body as ChatBody, signal, { plan: true, refusal: (s, b) => (s === 401 ? fail("signInAgain", 401) : refusal(s, b)) });
  let res = await send(token);
  if (res instanceof Response && res.status === 401 && (token = await accessToken(true))) res = await send(token);
  if (!(res instanceof Response)) return fail("unavailable", 502);
  // Our own 401 means "sign in to NeuralGTR" to the page (lib/chat/api-client.ts): the plan's is a refusal in words.
  return res.status === 401 ? fail("signInAgain", 400) : res;
}

// --- The window's calls --------------------------------------------------------------------------------------------

type Result = { ok: true; value: unknown } | { ok: false; error: string };

export async function installPlan(): Promise<void> {
  host = readHost();
  const text = await readSealed(planFile());
  try {
    state = startPlan(text ? (JSON.parse(text) as SavedPlan) : null);
  } catch {
    state = startPlan(null);
  }
  const handle = (channel: string, fn: () => Result) =>
    ipcMain.handle(channel, (e) => {
      fromApp(e);
      return fn();
    });
  const ok = (): Result => ({ ok: true, value: { ...view(), keychain: keychainAvailable() } });
  handle("plan:status", ok);
  handle("plan:sign-in", () => {
    dispatch({ type: "start" });
    return ok();
  });
  handle("plan:reopen", () => {
    if (listening) openPage(listening.attempt, listening.url);
    return ok();
  });
  handle("plan:cancel", () => {
    dispatch({ type: "cancel" });
    return ok();
  });
  handle("plan:sign-out", () => {
    dispatch({ type: "sign-out" });
    return ok();
  });
  handle("plan:welcomed", () => {
    host = { ...host, welcomed: true };
    saveHost();
    broadcast();
    return ok();
  });
}
