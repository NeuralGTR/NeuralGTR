/**
 * Signing NeuralGTR Desktop in to a NeuralGTR service (docs/product/desktop.md#signing-in): the driver of the sign-in
 * machine in src/account-rules.ts.
 *
 * The app asks the service for a link, opens the service's /link page in the person's browser, and polls until they
 * approve there; then it asks once more in its own window before keeping the session. The session token is kept
 * encrypted with the system keychain (`safeStorage`) and never reaches the page: the window's account requests (sync,
 * scheduled chats, computers; `forwardsToAccount`) are sent to the service from here with the token as the session
 * cookie, and everything else stays on the bundled server.
 */

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BrowserWindow, app, ipcMain, net, safeStorage, shell } from "electron";

import {
  accountOrigin,
  desktopUserAgent,
  forwardsToAccount,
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
const KEYCHAIN_MISSING = "Signing in needs the system keychain, which isn't available.";

type Result = { ok: true; value: unknown } | { ok: false; error: string };

const accountFile = () => path.join(app.getPath("userData"), "account.bin");

/** The service this build offers (scripts/build-info.mjs, NEURALGTR_ACCOUNT_SERVER), or "" to ask. */
function buildServer(): string {
  try {
    const info = JSON.parse(readFileSync(path.join(here, "build-info.json"), "utf8")) as { accountServer?: string | null };
    return (info.accountServer && accountOrigin(info.accountServer)) || "";
  } catch {
    return "";
  }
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
    return { status: "signed-in", server, token: s.token, user: s.user };
  } catch {
    return startAccount(buildServer());
  }
}

let state: AccountState = startAccount("");
const userAgent = () => desktopUserAgent(app.getVersion(), process.platform);

function broadcast(): void {
  for (const w of BrowserWindow.getAllWindows()) if (isAppUrl(w.webContents.getURL())) w.webContents.send("account:changed", viewOf(state));
}

function dispatch(ev: AccountEvent): void {
  const r = transition(state, ev);
  if (r.state === state) return;
  state = r.state;
  for (const e of r.effects) run(e);
  broadcast();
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

let pollTimer: ReturnType<typeof setTimeout> | null = null;
let pollSeconds = 3;

function run(e: AccountEffect): void {
  switch (e.type) {
    case "request-link":
      void (async () => {
        try {
          const res = await post(`${e.server}/api/auth/device`, { name: hostname().replace(/\.local$/, "") });
          if (res.status === 404) return dispatch({ type: "failed", attempt: e.attempt, error: "That service doesn't have accounts turned on." });
          if (!res.ok) return dispatch({ type: "failed", attempt: e.attempt, error: await errorOf(res) });
          const b = (await res.json()) as { deviceCode?: unknown; userCode?: unknown; expiresAt?: unknown; interval?: unknown };
          if (typeof b.deviceCode !== "string" || typeof b.userCode !== "string" || typeof b.expiresAt !== "number") {
            return dispatch({ type: "failed", attempt: e.attempt, error: "That address isn't a NeuralGTR service." });
          }
          pollSeconds = typeof b.interval === "number" ? Math.min(Math.max(b.interval, 2), 30) : 3;
          dispatch({ type: "linked", attempt: e.attempt, userCode: b.userCode, deviceCode: b.deviceCode, expiresAt: b.expiresAt });
        } catch {
          dispatch({ type: "failed", attempt: e.attempt, error: unreachable(e.server) });
        }
      })();
      return;
    case "open-browser":
      void shell.openExternal(e.url);
      return;
    case "poll":
      if (pollTimer) clearTimeout(pollTimer);
      pollTimer = setTimeout(async () => {
        pollTimer = null;
        try {
          const res = await post(`${e.server}/api/auth/device/token`, { deviceCode: e.deviceCode });
          if (res.status === 410) return dispatch({ type: "failed", attempt: e.attempt, error: "The sign-in link ran out. Start again." });
          if (!res.ok) return dispatch({ type: "failed", attempt: e.attempt, error: await errorOf(res) });
          const b = (await res.json()) as { status?: unknown; token?: unknown; user?: { id?: unknown; email?: unknown; name?: unknown } };
          if (b.status === "pending") return dispatch({ type: "pending", attempt: e.attempt });
          if (b.status === "denied") return dispatch({ type: "failed", attempt: e.attempt, error: "Signing in was turned down in the browser." });
          if (b.status === "approved" && typeof b.token === "string" && typeof b.user?.id === "string") {
            const user = { id: b.user.id, email: String(b.user.email ?? ""), name: String(b.user.name ?? "") };
            return dispatch({ type: "approved", attempt: e.attempt, token: b.token, user });
          }
          dispatch({ type: "failed", attempt: e.attempt, error: "The service sent an answer the app doesn't understand." });
        } catch {
          // A dropped connection while waiting: keep waiting; the link's own expiry (410) ends it.
          dispatch({ type: "pending", attempt: e.attempt });
        }
      }, pollSeconds * 1000);
      return;
    case "save":
      if (state.status !== "signed-in") return;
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
    const server = typeof a.server === "string" ? accountOrigin(a.server) : null;
    if (!server) return { ok: false, error: "Give the service's https address (http only for localhost)." };
    if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: KEYCHAIN_MISSING };
    dispatch({ type: "start", server });
    return view();
  });
  handle("account:confirm", () => {
    dispatch({ type: "confirm" });
    return view();
  });
  handle("account:cancel", () => {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
    dispatch({ type: "cancel" });
    return view();
  });
  handle("account:sign-out", () => {
    dispatch({ type: "sign-out" });
    return view();
  });
}
