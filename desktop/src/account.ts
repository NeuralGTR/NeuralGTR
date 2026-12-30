/**
 * Signing NeuralGTR Desktop in to a NeuralGTR service (docs/product/desktop.md#signing-in): the driver of the sign-in
 * machine in src/account-rules.ts.
 *
 * The way native apps sign in with OAuth (RFC 8252, PKCE): the app listens on a random loopback port, opens the
 * service's /link page in the person's browser with that port, a random state and the hash of a secret verifier, and
 * waits. When the person approves, the service sends the browser back to the loopback port with a one-time code, and
 * the app trades the code and its verifier for a session. The session token is kept
 * encrypted with the system keychain (`safeStorage`) and never reaches the page: the window's account requests (sync,
 * scheduled chats, shared chats, the account's provider list; `accountRoute`) are sent to the service from here with
 * the token as the session cookie, and everything else stays on the bundled server. The bundled server reaches the
 * account's providers through the relay below. Each of those features can be turned off in Settings → Your data.
 */

import { ACCOUNT_FEATURES, accountRoute, featureOffMessage, readFeatures, savedFeatures, type AccountFeature, type AccountFeatures } from "@/lib/accounts/features";
import { translator } from "@/lib/i18n/core";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { hostname } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

import { BrowserWindow, app, ipcMain, net, shell } from "electron";
import { appLocale } from "./app-locale.js";
import { keychainAvailable, readSealed, writeSealed } from "./keychain.js";

import {
  accountOrigin,
  desktopUserAgent,
  hostedPath,
  linkPageUrl,
  readCallback,
  relayCredential,
  relayPath,
  sessionFromSetCookie,
  startAccount,
  transition,
  viewOf,
  type AccountEffect,
  type AccountEvent,
  type AccountState,
  type AccountUser,
} from "./account-rules.js";
import { isPlanConnection, planConnection, planRelay } from "./chatgpt-plan.js";
import { fromApp } from "./code/host.js";
import { computerId } from "./code/this-computer.js";
import { isAppUrl } from "./policy.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const REQUEST_TIMEOUT = 15_000;

type Result = { ok: true; value: unknown } | { ok: false; error: string };

/** A run from source (`npm start`) may use the local dev server; the installed app may not (accountOrigin). */
const fromSource = () => ({ local: !app.isPackaged });

const accountFile = () => path.join(app.getPath("userData"), "account.bin");
const featuresFile = () => path.join(app.getPath("userData"), "account-features.json");

/**
 * The service this build offers (app/packaging/stage.mjs, NEURALGTR_ACCOUNT_SERVER). A run from source without one
 * offers the local dev server (`npm run dev` in web/), where the developer is signed in; a packaged build without one asks.
 */
function buildServer(): string {
  try {
    const info = JSON.parse(readFileSync(path.join(here, "build-info.json"), "utf8")) as { accountServer?: string | null };
    const set = info.accountServer && accountOrigin(info.accountServer, fromSource());
    if (set) return set;
  } catch {
    // no build info: a run from source before `npm run build`
  }
  return app.isPackaged ? "" : "http://localhost:3000";
}

interface Saved {
  server: string;
  token: string;
  user: AccountUser;
}

async function load(): Promise<AccountState> {
  try {
    const text = await readSealed(accountFile());
    if (text === null) return startAccount(buildServer());
    const s = JSON.parse(text) as Saved;
    // A sign-in a run from source made to the local dev server is left to it (accountOrigin): signed out here.
    const server = accountOrigin(s.server, fromSource());
    if (!server || typeof s.token !== "string" || !s.user?.id) return startAccount(buildServer());
    return { status: "signed-in", attempt: 0, server, token: s.token, user: s.user };
  } catch {
    return startAccount(buildServer());
  }
}

let state: AccountState = startAccount("");
/** Settings → Your data's switches (web/src/lib/accounts/features.ts), kept here so the page can't get around them. */
let features: AccountFeatures = readFeatures(null);
const userAgent = () => desktopUserAgent(app.getVersion(), process.platform);
// `computer`: this computer's id in the account, so the window leaves itself out of the account's computers it may use.
const viewNow = () => ({ ...viewOf(state), features, computer: computerId() });

function broadcast(): void {
  for (const w of BrowserWindow.getAllWindows()) if (isAppUrl(w.webContents.getURL())) w.webContents.send("account:changed", viewNow());
}

const watchers = new Set<() => void>();

function dispatch(ev: AccountEvent): void {
  const r = transition(state, ev);
  if (r.state === state) return;
  state = r.state;
  providerList = null;
  for (const e of r.effects) run(e);
  broadcast();
  for (const fn of watchers) fn();
}

/** Hears every change of the sign-in (signed in, out, a rotated session). */
export function watchAccount(fn: () => void): void {
  watchers.add(fn);
}

/** The service the app is signed in to, or null. */
/** The service this computer signs in to, signed in or not: where its relay most likely is. Empty when there is none. */
export const accountService = (): string => state.server;
export const signedInService = (): string | null => (state.status === "signed-in" ? state.server : null);

/**
 * One request of the main process's own to the service, with the app's session (Code -> Your computers,
 * src/code/agent-host.ts). Whether it worked; a 401 signs the app out, as for the window's requests.
 */
export async function accountRequest(method: "PUT" | "DELETE", pathname: string, body?: unknown): Promise<boolean> {
  if (state.status !== "signed-in") return false;
  const { server, token } = state;
  try {
    const res = await net.fetch(`${server}${pathname}`, {
      method,
      headers: { "content-type": "application/json", "user-agent": userAgent(), "accept-language": appLocale(), cookie: `ngtr_session=${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    if (res.status === 401 && state.status === "signed-in" && state.token === token) dispatch({ type: "ended" });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * One JSON request of the main process's own to the service, with the app's session: its status and body. For the
 * cloud computers of Code sessions (src/code/cloud.ts, the broker at /api/cloud/runs). Throws when signed out or the
 * service can't be reached; a 401 signs the app out, as for the window's requests.
 */
export async function accountJson(method: "GET" | "POST" | "DELETE", pathname: string, body?: unknown): Promise<{ status: number; body: unknown }> {
  if (state.status !== "signed-in") throw new Error("Sign in to use cloud computers.");
  const { server, token } = state;
  const res = await net.fetch(`${server}${pathname}`, {
    method,
    headers: { "content-type": "application/json", "user-agent": userAgent(), "accept-language": appLocale(), cookie: `ngtr_session=${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    // A start waits for the provider to make the sandbox (the broker gives it 60 seconds).
    signal: AbortSignal.timeout(method === "POST" ? 90_000 : REQUEST_TIMEOUT),
  });
  if (res.status === 401 && state.status === "signed-in" && state.token === token) dispatch({ type: "ended" });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** The id of the account the app is signed in to, or null. */
export const signedInUserId = (): string | null => (state.status === "signed-in" ? state.user.id : null);

/** Whether one of the account features is on for this app (Settings → Your data); false when signed out. */
export const accountFeatureOn = (f: AccountFeature): boolean => state.status === "signed-in" && features[f];

/**
 * One GET of the main process's own to the service, with the app's session: the JSON it answers, or null when signed
 * out, unreachable or refused. A 401 signs the app out, as for the window's requests.
 */
export async function accountGet(pathname: string): Promise<unknown> {
  if (state.status !== "signed-in") return null;
  const { server, token } = state;
  try {
    const res = await net.fetch(`${server}${pathname}`, {
      headers: { "user-agent": userAgent(), cookie: `ngtr_session=${token}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    if (res.status === 401 && state.status === "signed-in" && state.token === token) dispatch({ type: "ended" });
    return res.ok ? ((await res.json()) as unknown) : null;
  } catch {
    return null;
  }
}

/**
 * The account's browser-link key (web/src/app/api/browser-link), for the agent host's link to the extension: a browser
 * signed in to the same account pairs with no code (docs/product/browser-extension.md#through-your-account). Null when
 * signed out or the service can't be reached; a 401 signs the app out, as for its other requests.
 */
export async function browserLinkKey(): Promise<string | null> {
  if (state.status !== "signed-in") return null;
  const { server, token } = state;
  try {
    const res = await net.fetch(`${server}/api/browser-link`, {
      headers: { "user-agent": userAgent(), cookie: `ngtr_session=${token}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    if (res.status === 401 && state.status === "signed-in" && state.token === token) dispatch({ type: "ended" });
    if (!res.ok) return null;
    const body = (await res.json()) as { key?: unknown };
    return typeof body.key === "string" && body.key.length >= 32 ? body.key : null;
  } catch {
    return null;
  }
}

/** The service's error text, or a plain one. */
async function errorOf(res: Response): Promise<string> {
  try {
    const b = (await res.json()) as { error?: unknown };
    if (typeof b.error === "string" && b.error) return b.error;
  } catch {
    // not JSON
  }
  return `The service answered ${res.status}.`;
}

const post = (url: string, body: unknown, token?: string) =>
  net.fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": userAgent(), "accept-language": appLocale(), ...(token ? { cookie: `ngtr_session=${token}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT),
  });

const t = translator("desktop");
const unreachable = (server: string) => t("account.unreachable", { host: new URL(server).host });

/** How long the app waits for the browser before giving up. */
const WAIT_MS = 10 * 60_000;

/** The listener for the current attempt, and the page to open again. */
let listening: { attempt: number; server: Server; timer: ReturnType<typeof setTimeout>; url: string } | null = null;

function stopListening(attempt?: number): void {
  if (!listening || (attempt !== undefined && listening.attempt !== attempt)) return;
  clearTimeout(listening.timer);
  listening.server.close();
  listening = null;
}

/** The page the browser tab shows after coming back: the app's own words, nothing from the request. */
function donePage(ok: boolean, text: string): string {
  const title = ok ? "You're signed in" : "Not signed in";
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NeuralGTR</title>
<style>:root{color-scheme:light dark;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}body{margin:0;min-height:100vh;display:grid;place-items:center;background:Canvas;color:CanvasText}
main{max-width:22rem;padding:2rem;text-align:center}h1{font-size:1.25rem;margin:0 0 .5rem}p{margin:0;opacity:.7;line-height:1.5}</style>
<main><h1>${title}</h1><p>${text}</p></main>`;
}

/** Brings the main window forward, where Settings shows who is signed in (main.ts gives it to `installAccount`). */
let showApp: () => void = () => undefined;
function focusApp(): void {
  showApp();
  if (process.platform === "darwin") app.focus({ steal: true });
}

async function redeem(server: string, code: string, verifier: string): Promise<{ token: string; user: AccountUser } | { error: string }> {
  try {
    const res = await post(`${server}/api/auth/device/token`, { code, verifier });
    if (res.status === 404) return { error: t("account.noAccounts") };
    if (!res.ok) return { error: await errorOf(res) };
    const b = (await res.json()) as { token?: unknown; user?: { id?: unknown; email?: unknown; name?: unknown } };
    if (typeof b.token !== "string" || typeof b.user?.id !== "string") return { error: t("account.unclear") };
    return { token: b.token, user: { id: b.user.id, email: String(b.user.email ?? ""), name: String(b.user.name ?? "") } };
  } catch {
    return { error: unreachable(server) };
  }
}

/** Without the page there is nothing to wait for. */
function openPage(attempt: number, url: string): void {
  shell.openExternal(url).catch(() => dispatch({ type: "failed", attempt, error: t("account.noBrowser") }));
}

function listen(attempt: number, server: string): void {
  stopListening();
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(24).toString("base64url");
  let used = false;
  const http = createServer((req, res) => {
    const reply = (status: number, html: string) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
      res.end(html);
    };
    const got = req.method === "GET" && !used ? readCallback(new URL(req.url ?? "/", "http://127.0.0.1"), state) : null;
    if (!got) return reply(404, donePage(false, "This page isn't part of signing in."));
    used = true;
    if ("error" in got) {
      reply(200, donePage(false, `${got.error} You can close this tab.`));
      dispatch({ type: "failed", attempt, error: got.error });
      return;
    }
    void redeem(server, got.code, verifier).then((r) => {
      if ("error" in r) {
        reply(200, donePage(false, `${r.error} Try again from the app.`));
        dispatch({ type: "failed", attempt, error: r.error });
      } else {
        reply(200, donePage(true, "You can close this tab and go back to NeuralGTR."));
        dispatch({ type: "approved", attempt, token: r.token, user: r.user });
        focusApp();
      }
    });
  });
  http.on("error", () => dispatch({ type: "failed", attempt, error: t("account.noWait") }));
  // Loopback only, on a port the system picks: nothing outside this computer can reach it.
  http.listen(0, "127.0.0.1", () => {
    const address = http.address();
    if (!address || typeof address === "string") return dispatch({ type: "failed", attempt, error: t("account.noWait") });
    const url = linkPageUrl(server, { port: address.port, state, challenge, name: hostname().replace(/\.local$/, "") });
    const timer = setTimeout(() => dispatch({ type: "failed", attempt, error: t("account.tooLong") }), WAIT_MS);
    listening = { attempt, server: http, timer, url };
    openPage(attempt, url);
  });
}

function run(e: AccountEffect): void {
  switch (e.type) {
    case "listen":
      listen(e.attempt, e.server);
      return;
    case "stop":
      stopListening(e.attempt);
      return;
    case "save":
      if (state.status !== "signed-in") return;
      if (!keychainAvailable()) return;
      // On failure: signed in for this launch; the next launch asks again.
      void writeSealed(accountFile(), JSON.stringify({ server: state.server, token: state.token, user: state.user } satisfies Saved)).catch(() => undefined);
      return;
    case "clear":
      // After any save still being written.
      void writeSealed(accountFile(), null).catch(() => undefined);
      return;
    case "revoke":
      void post(`${e.server}/api/auth/logout`, {}, e.token).catch(() => undefined);
      return;
  }
}

/**
 * Sends one of the window's requests to the service when the app is signed in and the request is an account one;
 * otherwise null, and the bundled server answers. The page's sign-out (POST /api/auth/logout) signs the app out.
 * The service's cookies are dropped: the session lives here, not in the window.
 */
export async function accountForward(req: Request, url: URL): Promise<Response | null> {
  if (state.status !== "signed-in") return null;
  if (req.method === "POST" && url.pathname === "/api/auth/logout") {
    dispatch({ type: "sign-out" });
    return Response.json({ ok: true });
  }
  const route = accountRoute(req.method, url.pathname);
  if (!route) return null;
  if (route !== "account" && !features[route]) return Response.json({ error: featureOffMessage(route, "app") }, { status: 403 });
  // Settings read, saved or removed a provider or the search engine (here, or after another device did, which the
  // page hears from GET /api/sync/events): the relay lists the account's providers afresh.
  if (route === "providers") providerList = null;
  const { server, token } = state;
  const headers = new Headers();
  for (const h of ["content-type", "accept"]) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  headers.set("cookie", `ngtr_session=${token}`);
  headers.set("user-agent", userAgent());
  headers.set("accept-language", appLocale());
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  let res: Response;
  try {
    res = await net.fetch(`${server}${url.pathname}${url.search}`, {
      method: req.method,
      headers,
      body: hasBody ? req.body : undefined,
      redirect: "manual",
      ...(hasBody ? { duplex: "half" } : {}),
    } as RequestInit);
  } catch {
    return Response.json({ error: unreachable(server) }, { status: 502 });
  }
  // The session ended on the service (signed out there, expired, suspended): the app is signed out too.
  if (res.status === 401 && state.status === "signed-in" && state.token === token) dispatch({ type: "ended" });
  if (url.pathname === "/api/auth/session" && res.ok) {
    const text = await res.text();
    let info: { user?: unknown } = {};
    try {
      info = JSON.parse(text) as { user?: unknown };
    } catch {
      // passed through below
    }
    if (info.user === null && state.status === "signed-in" && state.token === token) dispatch({ type: "ended" });
    return new Response(text, { status: res.status, headers: { "content-type": res.headers.get("content-type") ?? "application/json" } });
  }
  // A new password or two-step change rotates the session: keep the new token, or sign out when the service cleared it.
  const session = sessionFromSetCookie(res.headers.getSetCookie());
  if (session && state.status === "signed-in" && state.token === token) dispatch({ type: "rotated", from: token, token: session });
  else if (session === "" && state.status === "signed-in" && state.token === token) dispatch({ type: "ended" });
  const out = new Headers(res.headers);
  out.delete("set-cookie");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
}

/**
 * One of the window's requests to the phone relay (`relayPath`), sent to the service's relay: the window's page may
 * only call its own origin, and the service is the one relay it reaches. No session or cookie goes with it; the relay
 * needs none. The service's answer streams back as it comes (the relay's listening stream).
 */
export async function relayForward(req: Request, url: URL): Promise<Response | null> {
  const to = relayPath(req.method, url);
  if (!to) return null;
  const { server } = state;
  // No service in this build: the relay answers as one that is turned off.
  if (!server) return Response.json({ error: "Not found." }, { status: 404 });
  const headers = new Headers({ "user-agent": userAgent(), "accept-language": appLocale() });
  for (const h of ["content-type", "accept"]) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  const post = req.method === "POST";
  try {
    const res = await net.fetch(`${server}${to}`, {
      method: req.method,
      headers,
      body: post ? req.body : undefined,
      redirect: "manual",
      cache: "no-store",
      ...(post ? { duplex: "half" } : {}),
    } as RequestInit);
    const out = new Headers();
    for (const h of ["content-type", "cache-control", "retry-after"]) {
      const v = res.headers.get(h);
      if (v) out.set(h, v);
    }
    return new Response(res.status === 204 ? null : res.body, { status: res.status, headers: out });
  } catch {
    return Response.json({ error: unreachable(server) }, { status: 502 });
  }
}

/** The account's provider list as the service last gave it (no keys), for the relay; cleared on any change. */
let providerList: { token: string; at: number; body: string } | null = null;
const LIST_TTL = 60_000;

/** The account's list with the ChatGPT plan's connection added while it is signed in (src/chatgpt-plan.ts). */
async function relayList(): Promise<string> {
  const body = await accountList();
  const plan = planConnection();
  if (!plan) return body;
  try {
    const list = JSON.parse(body) as { connections?: unknown[] };
    return JSON.stringify({ ...list, connections: [...(Array.isArray(list.connections) ? list.connections : []), plan] });
  } catch {
    return JSON.stringify({ connections: [plan] });
  }
}

async function accountList(): Promise<string> {
  const none = JSON.stringify({ connections: [] });
  // Said, so a chat with one of them hears that the account can't be reached, not that its provider was removed.
  const unread = JSON.stringify({ connections: [], unread: true });
  if (state.status !== "signed-in" || !features.providers) return none;
  const { server, token } = state;
  if (providerList?.token === token && Date.now() - providerList.at < LIST_TTL) return providerList.body;
  try {
    const res = await net.fetch(`${server}/api/providers`, {
      headers: { "user-agent": userAgent(), cookie: `ngtr_session=${token}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    if (res.status === 401 && state.status === "signed-in" && state.token === token) dispatch({ type: "ended" });
    if (!res.ok) return res.status === 401 ? none : unread;
    const body = await res.text();
    if (state.status === "signed-in" && state.token === token) providerList = { token, at: Date.now(), body };
    return body;
  } catch {
    // The service is down: the account's providers are left out until it answers again.
    return unread;
  }
}

async function relayRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const fail = (status: number, error: string) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify({ error }));
  };
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  // Read whole: a request for the ChatGPT plan's connection is answered here, with the plan's token
  // (src/chatgpt-plan.ts); the rest goes to the service.
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks);
  let parsed: { id?: unknown; op?: unknown; model?: unknown; body?: unknown } | null = null;
  try {
    parsed = JSON.parse(raw.toString("utf8")) as { id?: unknown; op?: unknown; model?: unknown; body?: unknown };
  } catch {
    // not JSON: the service says so
  }
  if (parsed && isPlanConnection(parsed.id)) return pipeOut(res, await planRelay(parsed, abort.signal).catch(() => Response.json({ error: "The ChatGPT plan request failed." }, { status: 502 })));
  if (state.status !== "signed-in") return fail(401, t("account.signInProviders"));
  if (!features.providers) return fail(403, featureOffMessage("providers", "app"));
  const { server, token } = state;
  let up: Response;
  try {
    up = await net.fetch(`${server}/api/providers/relay`, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": userAgent(), "accept-language": appLocale(), cookie: `ngtr_session=${token}` },
      body: raw,
      signal: abort.signal,
    } as RequestInit);
  } catch {
    return abort.signal.aborted ? undefined : fail(502, unreachable(server));
  }
  if (up.status === 401 && state.status === "signed-in" && state.token === token) dispatch({ type: "ended" });
  pipeOut(res, up);
}

function pipeOut(res: ServerResponse, up: Response): void {
  res.writeHead(up.status, { "content-type": up.headers.get("content-type") ?? "application/json", "cache-control": "no-store" });
  if (!up.body) return void res.end();
  Readable.fromWeb(up.body as import("node:stream/web").ReadableStream).on("error", () => res.destroy()).pipe(res);
}

/**
 * One of the bundled server's requests to the service's hosted models (docs/product/desktop.md#hosted-models): sent to
 * the service the app uses, with the session when signed in (the account's allowance) and without when not (a guest,
 * held to the guest allowance by this computer's address), and the reply streamed back. The service holds the GPUs' key.
 */
async function relayHosted(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
  const fail = (status: number, error: string) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify({ error }));
  };
  const server = state.server;
  if (!server) return fail(503, t("account.noService"));
  const token = state.status === "signed-in" ? state.token : null;
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  const post = req.method === "POST";
  let up: Response;
  try {
    up = await net.fetch(`${server}${pathname}`, {
      method: req.method,
      headers: { "content-type": "application/json", "user-agent": userAgent(), "accept-language": appLocale(), ...(token ? { cookie: `ngtr_session=${token}` } : {}) },
      ...(post ? { body: Readable.toWeb(req) as ReadableStream, duplex: "half" } : {}),
      signal: abort.signal,
    } as RequestInit);
  } catch {
    return abort.signal.aborted ? undefined : fail(502, unreachable(server));
  }
  const type = up.headers.get("content-type") ?? "";
  // A proxy's own error page in front of the service (Heroku's router after 30 s with no byte, a gateway error) says
  // nothing a person can use, and would be shown as the reply: say what happened instead.
  if (!up.ok && !/json|event-stream/i.test(type)) {
    await up.body?.cancel().catch(() => undefined);
    return fail(502, `${new URL(server).host} didn't answer (HTTP ${up.status}). Try again in a minute.`);
  }
  const headers: Record<string, string> = { "content-type": type || "application/json", "cache-control": "no-store" };
  // The service's limits, so a wait it asks for is kept (lib/chat/api-client.ts retryWait).
  for (const h of ["retry-after", "ratelimit", "ratelimit-policy"]) {
    const v = up.headers.get(h);
    if (v) headers[h] = v;
  }
  res.writeHead(up.status, headers);
  if (!up.body) return void res.end();
  Readable.fromWeb(up.body as import("node:stream/web").ReadableStream).on("error", () => res.destroy()).pipe(res);
}

/**
 * The bundled server's way to the service (web/src/lib/server/providers/relay.ts): a loopback listener that only
 * answers with the per-launch secret the server was started with, and only these requests: the account's providers
 * (the list, and one request with a key, which may also be a web search with the account's search engine) and
 * NeuralGTR's hosted models and web search (`/hosted`, the bundled server's model server unless it was given its own). The session
 * token is added here, so the server never has it.
 */
export function startRelay(): Promise<{ url: string; secret: string }> {
  const secret = randomBytes(32).toString("base64url");
  const expected = Buffer.from(secret);
  const http = createServer((req, res) => {
    const given = Buffer.from(relayCredential(req.headers));
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      res.writeHead(403).end();
      return;
    }
    if (req.method === "GET" && req.url === "/api/providers") {
      void relayList().then((body) => {
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(body);
      });
      return;
    }
    if (req.method === "POST" && req.url === "/api/providers/relay") return void relayRequest(req, res);
    const hosted = hostedPath(req.method ?? "", req.url ?? "");
    if (hosted === "health") return void res.writeHead(204).end();
    if (hosted) return void relayHosted(req, res, hosted);
    res.writeHead(404).end();
  });
  return new Promise((resolve, reject) => {
    http.once("error", reject);
    // Loopback only, on a port the system picks.
    http.listen(0, "127.0.0.1", () => {
      const address = http.address();
      if (!address || typeof address === "string") return reject(new Error("The account relay couldn't start."));
      resolve({ url: `http://127.0.0.1:${address.port}`, secret });
    });
  });
}

function loadFeatures(): AccountFeatures {
  try {
    return readFeatures(JSON.parse(readFileSync(featuresFile(), "utf8")));
  } catch {
    return readFeatures(null);
  }
}

export async function installAccount(show: () => void): Promise<void> {
  showApp = show;
  state = await load();
  features = loadFeatures();
  const handle = (channel: string, fn: (arg: Record<string, unknown>) => Result) =>
    ipcMain.handle(channel, (e, arg: unknown) => {
      fromApp(e);
      return fn((arg && typeof arg === "object" ? arg : {}) as Record<string, unknown>);
    });
  const view = (): Result => ({ ok: true, value: { ...viewNow(), keychain: keychainAvailable() } });

  handle("account:status", view);
  handle("account:sign-in", (a) => {
    // No address: the one the app already has (the build's service, or the last one used).
    const server = accountOrigin(typeof a.server === "string" && a.server.trim() ? a.server : state.server, fromSource());
    if (!server) return { ok: false, error: app.isPackaged ? "Give the service's https address." : "Give the service's https address (http only for localhost)." };
    // Without the keychain the session isn't written down ("save" skips it): signed in until the app quits.
    dispatch({ type: "start", server });
    return view();
  });
  handle("account:cancel", () => {
    dispatch({ type: "cancel" });
    return view();
  });
  /** Opens the same /link page again (the person closed the tab). */
  handle("account:reopen", () => {
    if (listening) openPage(listening.attempt, listening.url);
    return view();
  });
  /** One of Settings → Your data's switches (web/src/lib/accounts/features.ts). */
  handle("account:set-feature", (a) => {
    const feature = ACCOUNT_FEATURES.find((f) => f === a.feature);
    if (!feature || typeof a.on !== "boolean") return { ok: false, error: "Unknown setting." };
    features = { ...features, [feature satisfies AccountFeature]: a.on };
    providerList = null;
    try {
      writeFileSync(featuresFile(), JSON.stringify(savedFeatures(features)));
    } catch {
      // Kept for this launch; the next one starts from the last saved choice.
    }
    broadcast();
    return view();
  });
  handle("account:sign-out", () => {
    dispatch({ type: "sign-out" });
    return view();
  });
}
