/**
 * Pure rules for signing NeuralGTR Desktop in to a NeuralGTR service (docs/product/desktop.md#signing-in), kept free of
 * Electron imports so they can be unit tested: the sign-in's lifecycle (web/AGENTS.md#lifecycles-are-state-machines;
 * src/account.ts is its driver), which service addresses are accepted, and which of the window's requests go to the
 * service instead of the bundled server once signed in.
 */

import { isRoom } from "@/lib/pairing/channel";

export interface AccountUser {
  id: string;
  email: string;
  name: string;
}

export type AccountState =
  | { status: "signed-out"; attempt: number; server: string; error: null | string }
  /**
   * The browser is open on the service's /link page, and the app listens on a loopback port for the person's approval
   * (src/account.ts). Nothing here is secret: the verifier and state stay in the driver.
   */
  | { status: "waiting"; attempt: number; server: string }
  | { status: "signed-in"; attempt: number; server: string; token: string; user: AccountUser };

export type AccountEvent =
  | { type: "start"; server: string }
  | { type: "approved"; attempt: number; token: string; user: AccountUser }
  | { type: "failed"; attempt: number; error: string }
  | { type: "cancel" }
  | { type: "sign-out" }
  /** The service no longer takes the session (signed out on the web, expired, account suspended). */
  | { type: "ended" }
  /** A security change (new password, two-step) gave this session a new token in place of `from`. */
  | { type: "rotated"; from: string; token: string };

export type AccountEffect =
  /** Listen on a loopback port and open the browser on the service's /link page for it. */
  | { type: "listen"; attempt: number; server: string }
  /** Stop listening for this attempt (signed in, failed or cancelled). */
  | { type: "stop"; attempt: number }
  | { type: "save" }
  | { type: "clear" }
  /** Ends the session on the service (best effort) when signing out. */
  | { type: "revoke"; server: string; token: string };

// `attempt` counts sign-ins in every state, so a late result from an earlier one never matches the current one.
export const startAccount = (server: string, attempt = 0): AccountState => ({ status: "signed-out", attempt, server, error: null });

export function transition(s: AccountState, ev: AccountEvent): { state: AccountState; effects: AccountEffect[] } {
  const same = { state: s, effects: [] as AccountEffect[] };
  switch (ev.type) {
    case "start": {
      // Starting again while waiting (the person closed the tab) begins a new attempt with a fresh port and secret.
      if (s.status === "signed-in") return same;
      const attempt = s.attempt + 1;
      const stop: AccountEffect[] = s.status === "waiting" ? [{ type: "stop", attempt: s.attempt }] : [];
      return { state: { status: "waiting", attempt, server: ev.server }, effects: [...stop, { type: "listen", attempt, server: ev.server }] };
    }
    case "approved":
      if (s.status !== "waiting" || s.attempt !== ev.attempt) return same;
      return { state: { status: "signed-in", attempt: s.attempt, server: s.server, token: ev.token, user: ev.user }, effects: [{ type: "stop", attempt: s.attempt }, { type: "save" }] };
    case "failed":
      if (s.status !== "waiting" || s.attempt !== ev.attempt) return same;
      return { state: { status: "signed-out", attempt: s.attempt, server: s.server, error: ev.error }, effects: [{ type: "stop", attempt: s.attempt }] };
    case "cancel":
      if (s.status !== "waiting") return same;
      return { state: startAccount(s.server, s.attempt), effects: [{ type: "stop", attempt: s.attempt }] };
    case "sign-out":
      if (s.status !== "signed-in") return same;
      return { state: startAccount(s.server, s.attempt), effects: [{ type: "revoke", server: s.server, token: s.token }, { type: "clear" }] };
    case "rotated":
      // Only for the token the request went out with: a reply that lost a race with a sign-out changes nothing.
      if (s.status !== "signed-in" || s.token !== ev.from) return same;
      return { state: { ...s, token: ev.token }, effects: [{ type: "save" }] };
    case "ended":
      if (s.status !== "signed-in") return same;
      return { state: { status: "signed-out", attempt: s.attempt, server: s.server, error: "Your sign-in ended. Sign in again to keep syncing." }, effects: [{ type: "clear" }] };
  }
}

/** What the window may see: never the session token. */
export type AccountView =
  | { status: "signed-out"; server: string; error: string | null }
  | { status: "waiting"; server: string }
  | { status: "signed-in"; server: string; user: AccountUser };

export function viewOf(s: AccountState): AccountView {
  switch (s.status) {
    case "signed-out":
      return { status: s.status, server: s.server, error: s.error };
    case "waiting":
      return { status: s.status, server: s.server };
    case "signed-in":
      return { status: s.status, server: s.server, user: s.user };
  }
}

/** The service's /link page for one attempt: where the browser opens. */
export function linkPageUrl(server: string, q: { port: number; state: string; challenge: string; name: string; client?: "cli" }): string {
  return `${server}/link?${new URLSearchParams({ port: String(q.port), ...(q.client ? { client: q.client } : {}), state: q.state, challenge: q.challenge, name: q.name })}`;
}

/**
 * A request to the loopback listener: the code to trade, the person's refusal, or null for anything that isn't the
 * service's redirect for this attempt (another path, a wrong state from another page), which gets a 404.
 */
export function readCallback(url: URL, state: string): { code: string } | { error: string } | null {
  if (url.pathname !== "/callback" || url.searchParams.get("state") !== state) return null;
  const code = url.searchParams.get("code");
  if (code) return { code };
  return { error: url.searchParams.get("error") === "denied" ? "Signing in was turned down in the browser." : "The browser came back without signing in." };
}

/**
 * A service address as typed: its origin, or null. HTTPS only, except a local one (`http://localhost`, `127.0.0.1`)
 * for running the web app next to the desktop app while developing: only a run from source (`local`) takes it. A run
 * from source and the installed app share the data folder, so a sign-in to the dev server must not carry over to the
 * installed app, which would then send its account requests to a server that isn't the service it was built for.
 * No user name or password in it.
 */
export function accountOrigin(raw: string, { local }: { local: boolean }): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim().replace(/\/+$/, ""));
  } catch {
    return null;
  }
  if (u.username || u.password) return null;
  const isLocal = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLocal && local)) return null;
  return u.origin;
}

/**
 * What the app sends to the service while signed in, besides signing in itself, each with its own switch in
 * Settings → Your data (docs/product/desktop.md#what-goes-through-your-account). All on after signing in; the main
 * process keeps the choice and checks it for every request, so turning one off can't be undone from the page.
 */
export const ACCOUNT_FEATURES = ["providers", "sync", "schedules", "sharing"] as const;
export type AccountFeature = (typeof ACCOUNT_FEATURES)[number];
export type AccountFeatures = Record<AccountFeature, boolean>;

const FEATURE_NAMES: Record<AccountFeature, string> = {
  providers: "Your account's providers are",
  sync: "Sync is",
  schedules: "Scheduled chats are",
  sharing: "Shared chats are",
};

/** What a request to a feature that is off gets back, in the page's own words. */
export const featureOffMessage = (f: AccountFeature) => `${FEATURE_NAMES[f]} turned off for this app in Settings → Your data.`;

/** The saved switches (`{ off: [...] }`); anything unreadable leaves everything on. */
export function readFeatures(input: unknown): AccountFeatures {
  const off = input && typeof input === "object" && Array.isArray((input as { off?: unknown }).off) ? (input as { off: unknown[] }).off : [];
  return Object.fromEntries(ACCOUNT_FEATURES.map((f) => [f, !off.includes(f)])) as AccountFeatures;
}

export const savedFeatures = (f: AccountFeatures) => ({ off: ACCOUNT_FEATURES.filter((k) => !f[k]) });

/**
 * Which of the window's requests go to the service once signed in, and under which switch: "account" for the account
 * itself (always), a feature for one that can be turned off, or null for the bundled server. Testing a provider key
 * stays on this computer: a key kept on this device must not reach the service.
 */
export function accountRoute(method: string, pathname: string): AccountFeature | "account" | null {
  if (pathname === "/api/auth/session") return method === "GET" ? "account" : null;
  if (pathname === "/api/sync") return method === "GET" || method === "POST" ? "sync" : null;
  // The account's changes as they happen (another device synced, or saved a provider or the search engine).
  if (pathname === "/api/sync/events") return method === "GET" ? "sync" : null;
  if (pathname === "/api/schedules" || pathname.startsWith("/api/schedules/")) return pathname !== "/api/schedules/tick" ? "schedules" : null;
  // Shared chats and reports about them live on the service: people on other devices read and write them there.
  if (pathname === "/api/shared" || pathname.startsWith("/api/shared/")) return "sharing";
  // Code sessions shared as links: the stripped copy lives on the service, where the link is opened.
  if (pathname === "/api/shared-sessions" || pathname.startsWith("/api/shared-sessions/")) return "sharing";
  if (pathname === "/api/reports") return method === "POST" ? "sharing" : null;
  // Listing, saving and removing the account's provider keys (Settings → Models); using them goes through the relay.
  if (pathname === "/api/providers") return method === "GET" || method === "POST" || method === "DELETE" ? "providers" : null;
  // Shared models (docs/product/sharing.md#shared-models): your shares and the ones you're in live on the service; their
  // chats go through the relay like your own providers', under the same switch.
  if (pathname === "/api/model-shares" || pathname === "/api/model-shares/join" || pathname === "/api/model-shares/members") return "providers";
  // The account's search engine (Settings → Tools → Search with); searching with it goes through the relay too.
  if (pathname === "/api/providers/search") return method === "GET" || method === "PUT" || method === "DELETE" ? "providers" : null;
  // The account's sections in Settings. Adding a passkey stays on the service's site: a passkey belongs to its address.
  if (pathname === "/api/account/passkeys") return method === "GET" ? "account" : null;
  if (pathname === "/api/account" || pathname.startsWith("/api/account/")) return "account";
  return null;
}

/**
 * Which of the window's requests go to the phone relay of the service (Local Anywhere, the window as the device that
 * uses another computer's models; docs/product/local-anywhere.md#on-the-other-device): the path and query to send, or
 * null. Signed in or not, since the relay needs no account. Only as that device (`as=phone`): the window never listens
 * as a computer, which the agent host does itself, and nothing but a room's listen and post goes through.
 */
export function relayPath(method: string, url: URL): string | null {
  const m = /^\/api\/relay\/([^/]+)$/.exec(url.pathname);
  if (!m || !isRoom(m[1]) || (method !== "GET" && method !== "POST")) return null;
  if ([...url.searchParams.keys()].join() !== "as" || url.searchParams.get("as") !== "phone") return null;
  return `/api/relay/${m[1]}?as=phone`;
}

/**
 * What the relay does with one of the bundled server's requests to the hosted models (docs/product/desktop.md#hosted-models):
 * the service's path for the model list, chat completions and a web search (docs/product/search.md#in-the-desktop-app), "health" for a model server's wake call (answered by
 * the relay: the service wakes its GPUs itself), or null for anything else. The relay's URL is the bundled server's
 * one model server, so these are the paths it asks a model server for (web/src/lib/server/models.ts).
 */
export function hostedPath(method: string, url: string): string | "health" | null {
  if (method === "GET" && url === "/hosted/v1/models") return "/api/hosted/v1/models";
  if (method === "POST" && url === "/hosted/v1/chat/completions") return "/api/hosted/v1/chat/completions";
  if (method === "POST" && url === "/hosted/v1/search") return "/api/hosted/v1/search";
  if (method === "GET" && url === "/hosted/health") return "health";
  return null;
}

/**
 * The secret a request to the relay carries: the account relay's header, or the API key the bundled server sends a
 * model server (`Authorization: Bearer`, its NEURALGTR_API_KEY). "" when there is neither.
 */
export function relayCredential(headers: Record<string, string | string[] | undefined>): string {
  const own = headers["x-neuralgtr-relay"];
  if (typeof own === "string" && own) return own;
  const auth = headers.authorization;
  const m = typeof auth === "string" ? /^Bearer (\S+)$/.exec(auth) : null;
  return m?.[1] ?? "";
}

const SESSION_COOKIES = new Set(["ngtr_session", "__Host-ngtr_session"]);

/**
 * What a forwarded reply's Set-Cookie lines do to the session: a new token after a security change, "" when the
 * service cleared it, or null when they don't touch it. The app keeps the token itself; the lines never reach the page.
 */
export function sessionFromSetCookie(lines: string[]): string | null {
  let out: string | null = null;
  for (const line of lines) {
    const [pair, ...attrs] = line.split(";");
    const eq = pair.indexOf("=");
    if (eq < 0 || !SESSION_COOKIES.has(pair.slice(0, eq).trim())) continue;
    const value = decodeURIComponent(pair.slice(eq + 1).trim());
    const gone = attrs.some((a) => /^\s*max-age\s*=\s*0\s*$/i.test(a));
    // A reply may clear the old name and set the new one: a set token wins over a clear.
    if (value && !gone) out = value;
    else if (out === null) out = "";
  }
  return out;
}

/** How the app names itself to the service; the service's device list shows it (web/src/lib/accounts/client.ts deviceName). */
export function desktopUserAgent(version: string, platform: string): string {
  const os = platform === "darwin" ? "Macintosh; Mac OS X" : platform === "win32" ? "Windows" : "Linux";
  return `NeuralGTR-Desktop/${version} (${os})`;
}
