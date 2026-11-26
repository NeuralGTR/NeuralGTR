/**
 * Signing NeuralGTR Desktop in to a NeuralGTR service (docs/product/desktop.md#signing-in): the driver of the sign-in
 * machine in src/account-rules.ts.
 *
 * The way native apps sign in with OAuth (RFC 8252, PKCE): the app listens on a random loopback port, opens the
 * service's /link page in the person's browser with that port, a random state and the hash of a secret verifier, and
 * waits. When the person approves, the service sends the browser back to the loopback port with a one-time code, and
 * the app trades the code and its verifier for a session. The session token is kept
 * encrypted with the system keychain (`safeStorage`) and never reaches the page: the window's account requests (sync,
 * scheduled chats; `forwardsToAccount`) are sent to the service from here with the token as the session
 * cookie, and everything else stays on the bundled server.
 */

import { createHash, randomBytes } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { hostname } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BrowserWindow, app, ipcMain, net, safeStorage, shell } from "electron";

import {
  accountOrigin,
  desktopUserAgent,
  forwardsToAccount,
  linkPageUrl,
  readCallback,
  sessionFromSetCookie,
  startAccount,
  transition,
  viewOf,
  type AccountEffect,
  type AccountEvent,
  type AccountState,
  type AccountUser,
} from "./account-rules.js";
import { fromApp } from "./code/host.js";
import { isAppUrl } from "./policy.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const REQUEST_TIMEOUT = 15_000;

type Result = { ok: true; value: unknown } | { ok: false; error: string };

const accountFile = () => path.join(app.getPath("userData"), "account.bin");

/**
 * The service this build offers (scripts/build-info.mjs, NEURALGTR_ACCOUNT_SERVER). A run from source without one
 * offers the local dev server (`npm run dev` in web/), where the developer is signed in; a packaged build without one asks.
 */
function buildServer(): string {
  try {
    const info = JSON.parse(readFileSync(path.join(here, "build-info.json"), "utf8")) as { accountServer?: string | null };
    const set = info.accountServer && accountOrigin(info.accountServer);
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

function load(): AccountState {
  try {
    if (!safeStorage.isEncryptionAvailable()) return startAccount(buildServer());
    const s = JSON.parse(safeStorage.decryptString(readFileSync(accountFile()))) as Saved;
    const server = accountOrigin(s.server);
    if (!server || typeof s.token !== "string" || !s.user?.id) return startAccount(buildServer());
    return { status: "signed-in", attempt: 0, server, token: s.token, user: s.user };
  } catch {
    return startAccount(buildServer());
  }
}

let state: AccountState = startAccount("");
const userAgent = () => desktopUserAgent(app.getVersion(), process.platform);

function broadcast(): void {
  for (const w of BrowserWindow.getAllWindows()) if (isAppUrl(w.webContents.getURL())) w.webContents.send("account:changed", viewOf(state));
}

const watchers = new Set<() => void>();

function dispatch(ev: AccountEvent): void {
  const r = transition(state, ev);
  if (r.state === state) return;
  state = r.state;
  for (const e of r.effects) run(e);
  broadcast();
  for (const fn of watchers) fn();
}

/** Hears every change of the sign-in (signed in, out, a rotated session). */
export function watchAccount(fn: () => void): void {
  watchers.add(fn);
}

/** The service the app is signed in to, or null. */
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
      headers: { "content-type": "application/json", "user-agent": userAgent(), cookie: `ngtr_session=${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    if (res.status === 401 && state.status === "signed-in" && state.token === token) dispatch({ type: "ended" });
    return res.ok;
  } catch {
    return false;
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
    headers: { "content-type": "application/json", "user-agent": userAgent(), ...(token ? { cookie: `ngtr_session=${token}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT),
  });

const unreachable = (server: string) => `Couldn't reach ${new URL(server).host}. Check the address and your connection.`;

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

function focusApp(): void {
  const w = BrowserWindow.getAllWindows().find((x) => isAppUrl(x.webContents.getURL()));
  if (w) {
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  }
  if (process.platform === "darwin") app.focus({ steal: true });
}

async function redeem(server: string, code: string, verifier: string): Promise<{ token: string; user: AccountUser } | { error: string }> {
  try {
    const res = await post(`${server}/api/auth/device/token`, { code, verifier });
    if (res.status === 404) return { error: "That service doesn't have accounts turned on." };
    if (!res.ok) return { error: await errorOf(res) };
    const b = (await res.json()) as { token?: unknown; user?: { id?: unknown; email?: unknown; name?: unknown } };
    if (typeof b.token !== "string" || typeof b.user?.id !== "string") return { error: "The service sent an answer the app doesn't understand." };
    return { token: b.token, user: { id: b.user.id, email: String(b.user.email ?? ""), name: String(b.user.name ?? "") } };
  } catch {
    return { error: unreachable(server) };
  }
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
  http.on("error", () => dispatch({ type: "failed", attempt, error: "The app couldn't wait for the browser. Try again." }));
  // Loopback only, on a port the system picks: nothing outside this computer can reach it.
  http.listen(0, "127.0.0.1", () => {
    const address = http.address();
    if (!address || typeof address === "string") return dispatch({ type: "failed", attempt, error: "The app couldn't wait for the browser. Try again." });
    const url = linkPageUrl(server, { port: address.port, state, challenge, name: hostname().replace(/\.local$/, "") });
    const timer = setTimeout(() => dispatch({ type: "failed", attempt, error: "Signing in took too long. Try again." }), WAIT_MS);
    listening = { attempt, server: http, timer, url };
    void shell.openExternal(url);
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
      if (!safeStorage.isEncryptionAvailable()) return;
      try {
        const saved: Saved = { server: state.server, token: state.token, user: state.user };
        writeFileSync(accountFile(), safeStorage.encryptString(JSON.stringify(saved)), { mode: 0o600 });
      } catch {
        // Signed in for this launch; the next launch asks again.
      }
      return;
    case "clear":
      rmSync(accountFile(), { force: true });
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
  if (!forwardsToAccount(req.method, url.pathname)) return null;
  const { server, token } = state;
  const headers = new Headers();
  for (const h of ["content-type", "accept"]) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  headers.set("cookie", `ngtr_session=${token}`);
  headers.set("user-agent", userAgent());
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

export function installAccount(): void {
  state = load();
  const handle = (channel: string, fn: (arg: Record<string, unknown>) => Result) =>
    ipcMain.handle(channel, (e, arg: unknown) => {
      fromApp(e);
      return fn((arg && typeof arg === "object" ? arg : {}) as Record<string, unknown>);
    });
  const view = (): Result => ({ ok: true, value: { ...viewOf(state), keychain: safeStorage.isEncryptionAvailable() } });

  handle("account:status", view);
  handle("account:sign-in", (a) => {
    // No address: the one the app already has (the build's service, or the last one used).
    const server = accountOrigin(typeof a.server === "string" && a.server.trim() ? a.server : state.server);
    if (!server) return { ok: false, error: "Give the service's https address (http only for localhost)." };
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
    if (listening) void shell.openExternal(listening.url);
    return view();
  });
  handle("account:sign-out", () => {
    dispatch({ type: "sign-out" });
    return view();
  });
}
