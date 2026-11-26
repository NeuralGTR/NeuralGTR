/**
 * Pure rules for signing NeuralGTR Desktop in to a NeuralGTR service (docs/product/desktop.md#signing-in), kept free of
 * Electron imports so they can be unit tested: the sign-in's lifecycle (web/AGENTS.md#lifecycles-are-state-machines;
 * src/account.ts is its driver), which service addresses are accepted, and which of the window's requests go to the
 * service instead of the bundled server once signed in.
 */

export interface AccountUser {
  id: string;
  email: string;
  name: string;
}

export type AccountState =
  | { status: "signed-out"; server: string; error: string | null }
  /** Asking the service for a link. */
  | { status: "starting"; attempt: number; server: string }
  /** The browser is open on the service's /link page; polling until the person approves there. */
  | { status: "waiting"; attempt: number; server: string; userCode: string; deviceCode: string; expiresAt: number }
  /**
   * Approved in the browser. The app asks once more, in its own window, before it syncs: an approval for someone else's
   * account (a code they guessed or were sent) would otherwise upload this computer's chats to that account.
   */
  | { status: "confirm"; attempt: number; server: string; token: string; user: AccountUser }
  | { status: "signed-in"; server: string; token: string; user: AccountUser };

export type AccountEvent =
  | { type: "start"; server: string }
  | { type: "linked"; attempt: number; userCode: string; deviceCode: string; expiresAt: number }
  | { type: "pending"; attempt: number }
  | { type: "approved"; attempt: number; token: string; user: AccountUser }
  | { type: "failed"; attempt: number; error: string }
  | { type: "confirm" }
  | { type: "cancel" }
  | { type: "sign-out" }
  /** The service no longer takes the session (signed out on the web, expired, account suspended). */
  | { type: "ended" };

export type AccountEffect =
  | { type: "request-link"; attempt: number; server: string }
  | { type: "open-browser"; url: string }
  | { type: "poll"; attempt: number; server: string; deviceCode: string }
  | { type: "save" }
  | { type: "clear" }
  /** Ends a session on the service (best effort): a cancelled confirmation, or a sign-out. */
  | { type: "revoke"; server: string; token: string };

export const startAccount = (server: string): AccountState => ({ status: "signed-out", server, error: null });

const attemptOf = (s: AccountState) => ("attempt" in s ? s.attempt : 0);

export function transition(s: AccountState, ev: AccountEvent): { state: AccountState; effects: AccountEffect[] } {
  const same = { state: s, effects: [] as AccountEffect[] };
  const current = (attempt: number) => attemptOf(s) === attempt;
  switch (ev.type) {
    case "start": {
      if (s.status !== "signed-out") return same;
      const attempt = attemptOf(s) + 1;
      return { state: { status: "starting", attempt, server: ev.server }, effects: [{ type: "request-link", attempt, server: ev.server }] };
    }
    case "linked":
      if (s.status !== "starting" || !current(ev.attempt)) return same;
      return {
        state: { status: "waiting", attempt: s.attempt, server: s.server, userCode: ev.userCode, deviceCode: ev.deviceCode, expiresAt: ev.expiresAt },
        effects: [
          { type: "open-browser", url: `${s.server}/link?code=${encodeURIComponent(ev.userCode)}` },
          { type: "poll", attempt: s.attempt, server: s.server, deviceCode: ev.deviceCode },
        ],
      };
    case "pending":
      if (s.status !== "waiting" || !current(ev.attempt)) return same;
      return { state: s, effects: [{ type: "poll", attempt: s.attempt, server: s.server, deviceCode: s.deviceCode }] };
    case "approved":
      if (s.status !== "waiting" || !current(ev.attempt)) return same;
      return { state: { status: "confirm", attempt: s.attempt, server: s.server, token: ev.token, user: ev.user }, effects: [] };
    case "failed":
      if ((s.status !== "starting" && s.status !== "waiting") || !current(ev.attempt)) return same;
      return { state: { status: "signed-out", server: s.server, error: ev.error }, effects: [] };
    case "confirm":
      if (s.status !== "confirm") return same;
      return { state: { status: "signed-in", server: s.server, token: s.token, user: s.user }, effects: [{ type: "save" }] };
    case "cancel":
      if (s.status === "confirm") return { state: startAccount(s.server), effects: [{ type: "revoke", server: s.server, token: s.token }] };
      if (s.status === "starting" || s.status === "waiting") return { state: startAccount(s.server), effects: [] };
      return same;
    case "sign-out":
      if (s.status !== "signed-in") return same;
      return { state: startAccount(s.server), effects: [{ type: "revoke", server: s.server, token: s.token }, { type: "clear" }] };
    case "ended":
      if (s.status !== "signed-in") return same;
      return { state: { status: "signed-out", server: s.server, error: "Your sign-in ended. Sign in again to keep syncing." }, effects: [{ type: "clear" }] };
  }
}

/** What the window may see: never the session token or the device code. */
export type AccountView =
  | { status: "signed-out"; server: string; error: string | null }
  | { status: "starting"; server: string }
  | { status: "waiting"; server: string; userCode: string; expiresAt: number }
  | { status: "confirm"; server: string; user: AccountUser }
  | { status: "signed-in"; server: string; user: AccountUser };

export function viewOf(s: AccountState): AccountView {
  switch (s.status) {
    case "signed-out":
      return { status: s.status, server: s.server, error: s.error };
    case "starting":
      return { status: s.status, server: s.server };
    case "waiting":
      return { status: s.status, server: s.server, userCode: s.userCode, expiresAt: s.expiresAt };
    case "confirm":
    case "signed-in":
      return { status: s.status, server: s.server, user: s.user };
  }
}

/**
 * A service address as typed: its origin, or null. HTTPS only, except a local one (`http://localhost`, `127.0.0.1`)
 * for running the web app next to the desktop app while developing. No user name or password in it.
 */
export function accountOrigin(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim().replace(/\/+$/, ""));
  } catch {
    return null;
  }
  if (u.username || u.password) return null;
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
  return u.origin;
}

/**
 * Which of the window's requests go to the service once signed in, with the app's session: who is signed in, account
 * sync and scheduled chats. Everything else (models, tools, chats, sharing)
 * stays on the bundled server. Account security pages (password, two-step, deleting the account) are on the
 * service's own site, opened in the browser.
 */
export function forwardsToAccount(method: string, pathname: string): boolean {
  if (pathname === "/api/auth/session") return method === "GET";
  if (pathname === "/api/sync") return method === "GET" || method === "POST";
  if (pathname === "/api/schedules" || pathname.startsWith("/api/schedules/")) return pathname !== "/api/schedules/tick";
  return false;
}

/** How the app names itself to the service; the service's device list shows it (web/src/lib/accounts/client.ts deviceName). */
export function desktopUserAgent(version: string, platform: string): string {
  const os = platform === "darwin" ? "Macintosh; Mac OS X" : platform === "win32" ? "Windows" : "Linux";
  return `NeuralGTR-Desktop/${version} (${os})`;
}
