import "server-only";

/**
 * Signing NeuralGTR Desktop in from the browser (docs/product/desktop.md#signing-in), the way native apps sign in with
 * OAuth (RFC 8252 with PKCE, RFC 7636). The app listens on a loopback port, opens /link here with that port, a random
 * state and the hash of a secret it keeps (the challenge). The signed-in person approves; this server makes a one-time
 * code tied to the challenge and sends the browser to `http://127.0.0.1:<port>/callback`, on the person's own computer.
 * The app trades the code and its secret (the verifier) for a normal product session.
 *
 * The browser extension does the same with `extension=<its id>` instead of a port
 * (docs/product/browser-extension.md#signing-in): the code goes to `https://<id>.chromiumapp.org/callback`, the address
 * Chrome's sign-in window (chrome.identity.launchWebAuthFlow) hands to that extension alone, and the session it gets is
 * an extension session, which works only as a bearer token on the chat routes (http.ts).
 *
 * `ngtr login` (docs/product/desktop.md#ngtr-and-your-account) uses the desktop app's loopback flow with `client=cli`;
 * its session is bearer-only like the extension's, so a token read from the terminal's config can't change the account.
 *
 * A link someone else made and sent you gives them nothing: approving it sends the code to your own computer, and
 * without their verifier the code is useless anyway. Only the hash of the code is stored; it lasts two minutes and
 * is used once.
 */

import { timingSafeEqual } from "node:crypto";

import { AccountError, audit, toPublic, type Client, type UserRow } from "./core";
import { newToken, sha256 } from "./crypto";
import { get, run } from "./db";
import { CLI_METHOD, DESKTOP_METHOD, EXTENSION_METHOD, assertCanSignIn, startSession } from "./auth";
import { getUser } from "./users";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

export const CODE_MINUTES = 2;

const B64URL = /^[A-Za-z0-9_-]+$/;

/** A Chrome extension id: 32 letters a to p. */
const EXTENSION_ID = /^[a-p]{32}$/;

export type LinkKind = "desktop" | "extension" | "cli";

export interface LinkRequest {
  /** Where the code goes: the desktop app's (or ngtr's) loopback port, or the extension's id. */
  to: { kind: "desktop" | "cli"; port: number } | { kind: "extension"; id: string };
  state: string;
  challenge: string;
  name: string;
}

/** The app's request as /link received it, checked, or a 400. */
export function cleanLinkRequest(raw: { port?: unknown; client?: unknown; extension?: unknown; state?: unknown; challenge?: unknown; name?: unknown }): LinkRequest {
  const bad = () => new AccountError(errorText("accounts.deviceLinkForeign"), 400);
  let to: LinkRequest["to"];
  if (raw.extension !== undefined) {
    if (raw.port !== undefined || raw.client !== undefined || typeof raw.extension !== "string" || !EXTENSION_ID.test(raw.extension)) throw bad();
    to = { kind: "extension", id: raw.extension };
  } else {
    const port = typeof raw.port === "number" ? raw.port : typeof raw.port === "string" ? Number(raw.port) : NaN;
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw bad();
    if (raw.client !== undefined && raw.client !== "cli") throw bad();
    to = { kind: raw.client === "cli" ? "cli" : "desktop", port };
  }
  const { state, challenge } = raw;
  if (typeof state !== "string" || state.length < 16 || state.length > 128 || !B64URL.test(state)) throw bad();
  // S256: the base64url SHA-256 of the verifier, always 43 characters.
  if (typeof challenge !== "string" || challenge.length !== 43 || !B64URL.test(challenge)) throw bad();
  const fallback = to.kind === "extension" ? "NeuralGTR for Chrome" : to.kind === "cli" ? "ngtr" : "NeuralGTR Desktop";
  const name = (typeof raw.name === "string" ? raw.name.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 60) : "") || fallback;
  return { to, state, challenge, name };
}

// Always an address the server builds itself: the app's loopback port on this computer, or the extension's own
// redirect address, which Chrome gives only to that extension's sign-in window. A request can't send the code anywhere else.
const callback = (r: LinkRequest, q: Record<string, string>) => {
  const query = new URLSearchParams({ ...q, state: r.state });
  return r.to.kind === "extension" ? `https://${r.to.id}.chromiumapp.org/callback?${query}` : `http://127.0.0.1:${r.to.port}/callback?${query}`;
};

/** The signed-in person approves (or turns down) signing the app in to their account: where to send the browser. */
export async function decideDeviceLink(raw: Parameters<typeof cleanLinkRequest>[0], approve: boolean, user: UserRow, client: Client): Promise<{ redirect: string }> {
  const r = cleanLinkRequest(raw);
  if (!approve) return { redirect: callback(r, { error: "denied" }) };
  await assertCanSignIn(user, client, "password");
  const code = newToken();
  const now = Date.now();
  await run(
    "INSERT INTO device_links (id, challenge, user_id, name, kind, ip, user_agent, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    sha256(code),
    r.challenge,
    user.id,
    r.name,
    r.to.kind,
    client.ip,
    client.userAgent.slice(0, 300),
    now,
    now + CODE_MINUTES * 60_000,
  );
  await audit("auth.device_link", { actor: user.id, target: user.id, ip: client.ip, detail: { device: r.name, kind: r.to.kind } });
  return { redirect: callback(r, { code }) };
}

interface LinkRow {
  id: string;
  challenge: string;
  user_id: string;
  kind: LinkKind;
  expires_at: number;
}

const ended = () => new AccountError(errorText("accounts.deviceLinkEnded"), 410);

/**
 * The app trades the code and its verifier for a product session (30 days idle, 90 at most), listed under the account's
 * devices. The extension's and ngtr's are bearer tokens for the chat routes only (http.ts currentUser).
 */
export async function redeemDeviceLink(code: unknown, verifier: unknown, client: Client): Promise<{ token: string; user: ReturnType<typeof toPublic> }> {
  if (typeof code !== "string" || code.length > 100 || typeof verifier !== "string" || verifier.length < 43 || verifier.length > 128) {
    throw new AccountError("Not a sign-in code.", 400);
  }
  const id = sha256(code);
  const row = await get<LinkRow>("SELECT id, challenge, user_id, kind, expires_at FROM device_links WHERE id = ?", id);
  // Claimed by deleting it, whatever comes next: a code is tried once, so a wrong verifier can't be retried.
  if (!row || !(await run("DELETE FROM device_links WHERE id = ?", id))) throw ended();
  if (row.expires_at < Date.now()) throw ended();
  const a = Buffer.from(sha256(verifier));
  const b = Buffer.from(row.challenge);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw ended();
  const user = await getUser(row.user_id);
  if (!user) throw ended();
  await assertCanSignIn(user, client, "password");
  const token = await startSession(user, client, row.kind === "extension" ? EXTENSION_METHOD : row.kind === "cli" ? CLI_METHOD : DESKTOP_METHOD);
  return { token, user: toPublic(user) };
}
