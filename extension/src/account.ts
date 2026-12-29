/**
 * The extension's own NeuralGTR account (docs/product/browser-extension.md#signing-in): which NeuralGTR server its
 * side-panel chat talks to, and the session it signed in with there.
 *
 * Signing in is the desktop app's flow (docs/product/desktop.md#signing-in) with the extension's id in place of a
 * loopback port: Chrome's sign-in window (chrome.identity.launchWebAuthFlow) opens `<server>/link?extension=<id>`,
 * the person approves there in their browser session, and the server sends the window to
 * `https://<id>.chromiumapp.org/callback`, an address Chrome hands to this extension alone. The one-time code and
 * the PKCE verifier only this extension holds are traded for an extension session, kept in chrome.storage.local and
 * sent as a Bearer token. The server accepts that token on the chat routes only (web/src/lib/server/accounts/http.ts).
 *
 * The pure parts (addresses, the callback check) are tested in account.test.ts; the chrome.* calls are in functions.
 */
import { translator } from "@/lib/i18n/core";

import { isSessionReply } from "./connection";

const say = translator("extension");

declare const __NEURALGTR_SERVER__: string | undefined;

/** The server a fresh install talks to: `NEURALGTR_EXTENSION_SERVER` at build time (scripts/build.mjs), else a local dev server. */
export const DEFAULT_SERVER = (typeof __NEURALGTR_SERVER__ === "string" && __NEURALGTR_SERVER__) || "http://localhost:3000";

export interface AccountUser {
  email: string;
  name?: string | null;
}

export interface Account {
  server: string;
  token: string | null;
  user: AccountUser | null;
}

/**
 * A server address the person typed, as the origin the extension keeps (scheme, host, port), or null. http is
 * allowed for a self-hosted server on a LAN or Tailscale address; anything but http(s), or an address with a user
 * name or password in it, is not.
 */
export function cleanServer(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password || !u.hostname) return null;
  return u.origin;
}

/** The host permission the extension needs to talk to a server (asked once, when the person signs in or saves it). */
export const serverPattern = (server: string) => `${server}/*`;

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A PKCE pair (S256) and a state value, made fresh for each sign-in. */
export async function pkce(): Promise<{ verifier: string; challenge: string; state: string }> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  return { verifier, challenge, state: b64url(crypto.getRandomValues(new Uint8Array(24))) };
}

/** The sign-in page on the server for this extension (its /link page, extension form). */
export function linkUrl(server: string, extensionId: string, p: { state: string; challenge: string }, name = "NeuralGTR for Chrome"): string {
  return `${server}/link?${new URLSearchParams({ extension: extensionId, state: p.state, challenge: p.challenge, name })}`;
}

/**
 * The code from the address Chrome's sign-in window ended on: it must be this extension's callback and carry the
 * state this sign-in sent. A turned-down sign-in comes back with `error=denied` and no code.
 */
export function parseCallback(url: string, extensionId: string, state: string): { code: string } | { error: string } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { error: say("account.theSignInDidnT2") };
  }
  if (u.origin !== `https://${extensionId}.chromiumapp.org` || u.pathname !== "/callback") return { error: say("account.theSignInCameBack") };
  if (u.searchParams.get("state") !== state) return { error: say("account.theSignInDidnT") };
  const code = u.searchParams.get("code");
  if (!code) return { error: say("account.youDidnTSignThe") };
  return { code };
}

// ---------- chrome.storage and the server ----------

export async function loadAccount(): Promise<Account> {
  const got = await chrome.storage.local.get(["server", "token", "user"]);
  return { server: typeof got.server === "string" && got.server ? got.server : DEFAULT_SERVER, token: typeof got.token === "string" ? got.token : null, user: (got.user as AccountUser) ?? null };
}

/** Whether the extension may talk to the server yet (the person granted its host permission). */
export const hasServerAccess = (server: string) => chrome.permissions.contains({ origins: [serverPattern(server)] }).catch(() => false);

/**
 * Asks for access to the server. Chrome only shows the question in answer to a click, so call this first in the
 * click handler, before any other await.
 */
export const askServerAccess = (server: string) => chrome.permissions.request({ origins: [serverPattern(server)] }).catch(() => false);

/** Switches to another server: the old session is for the old one, so it is dropped (and ended there if possible). */
export async function setServer(server: string): Promise<void> {
  const now = await loadAccount();
  if (now.server === server) return;
  if (now.token) await signOut().catch(() => undefined);
  await chrome.storage.local.set({ server, token: null, user: null });
}

/**
 * Whether an address answers as NeuralGTR does, checked before the extension switches to it, so a page that only calls
 * itself NeuralGTR isn't used.
 */
export async function answersAsNeuralgtr(origin: string): Promise<boolean> {
  try {
    const res = await fetch(`${origin}/api/auth/session`, { credentials: "omit", signal: AbortSignal.timeout(8000) });
    return res.ok && isSessionReply(await res.json().catch(() => null));
  } catch {
    return false;
  }
}

export const authHeaders = (a: Pick<Account, "token">): Record<string, string> => (a.token ? { Authorization: `Bearer ${a.token}` } : {});

/** Whether the server has accounts on, and who the stored token signs in as (null when it ended). */
export async function serverSession(a: Account, signal?: AbortSignal): Promise<{ mode: "off" | "optional" | "required"; user: AccountUser | null }> {
  const res = await fetch(`${a.server}/api/auth/session`, { headers: authHeaders(a), credentials: "omit", signal });
  if (!res.ok) throw new Error(say("account.theServerAnswered", { status: res.status }));
  const s = (await res.json()) as { mode?: string; user?: AccountUser | null };
  const mode = s.mode === "off" || s.mode === "required" ? s.mode : "optional";
  return { mode, user: s.user ?? null };
}

/** The whole sign-in, from the click: access to the server, Chrome's sign-in window, then the code traded for a token. */
export async function signIn(server: string): Promise<AccountUser> {
  const id = chrome.runtime.id;
  const p = await pkce();
  let end: string | undefined;
  try {
    end = await chrome.identity.launchWebAuthFlow({ url: linkUrl(server, id, p), interactive: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(/did not approve|closed|cancel/i.test(msg) ? say("account.theSignInWindowWas") : say("account.couldnTOpenTheSign", { msg }), { cause: e });
  }
  const got = parseCallback(end ?? "", id, p.state);
  if ("error" in got) throw new Error(got.error);
  const res = await fetch(`${server}/api/auth/device/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    body: JSON.stringify({ code: got.code, verifier: p.verifier }),
  });
  const body = (await res.json().catch(() => ({}))) as { token?: string; user?: AccountUser; error?: string };
  if (!res.ok || !body.token || !body.user) throw new Error(body.error ?? say("account.theServerAnswered", { status: res.status }));
  await chrome.storage.local.set({ server, token: body.token, user: { email: body.user.email, name: body.user.name ?? null } });
  return body.user;
}

/** Ends the extension's session on the server (its token only, never the browser's own sign-in) and forgets it. */
export async function signOut(): Promise<void> {
  const a = await loadAccount();
  await chrome.storage.local.set({ token: null, user: null });
  if (a.token) await fetch(`${a.server}/api/auth/logout`, { method: "POST", headers: authHeaders(a), credentials: "omit" }).catch(() => undefined);
}
