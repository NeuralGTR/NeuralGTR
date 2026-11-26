import "server-only";

/**
 * Signing NeuralGTR Desktop in from the browser (docs/product/desktop.md#signing-in), the way native apps sign in with
 * OAuth (RFC 8252 with PKCE, RFC 7636). The app listens on a loopback port, opens /link here with that port, a random
 * state and the hash of a secret it keeps (the challenge). The signed-in person approves; this server makes a one-time
 * code tied to the challenge and sends the browser to `http://127.0.0.1:<port>/callback`, on the person's own computer.
 * The app trades the code and its secret (the verifier) for a normal product session.
 *
 * A link someone else made and sent you gives them nothing: approving it sends the code to your own computer, and
 * without their verifier the code is useless anyway. Only the hash of the code is stored; it lasts two minutes and
 * is used once.
 */

import { timingSafeEqual } from "node:crypto";

import { AccountError, audit, toPublic, type Client, type UserRow } from "./core";
import { newToken, sha256 } from "./crypto";
import { get, run } from "./db";
import { assertCanSignIn, startSession } from "./auth";
import { getUser } from "./users";

export const CODE_MINUTES = 2;

const B64URL = /^[A-Za-z0-9_-]+$/;

export interface LinkRequest {
  port: number;
  state: string;
  challenge: string;
  name: string;
}

/** The app's request as /link received it, checked, or a 400. */
export function cleanLinkRequest(raw: { port?: unknown; state?: unknown; challenge?: unknown; name?: unknown }): LinkRequest {
  const port = typeof raw.port === "number" ? raw.port : typeof raw.port === "string" ? Number(raw.port) : NaN;
  const { state, challenge } = raw;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new AccountError("This sign-in link isn't from NeuralGTR Desktop.", 400);
  if (typeof state !== "string" || state.length < 16 || state.length > 128 || !B64URL.test(state)) throw new AccountError("This sign-in link isn't from NeuralGTR Desktop.", 400);
  // S256: the base64url SHA-256 of the verifier, always 43 characters.
  if (typeof challenge !== "string" || challenge.length !== 43 || !B64URL.test(challenge)) throw new AccountError("This sign-in link isn't from NeuralGTR Desktop.", 400);
  const name = (typeof raw.name === "string" ? raw.name.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 60) : "") || "NeuralGTR Desktop";
  return { port, state, challenge, name };
}

// Always the loopback address the server builds itself: a request can't send the browser anywhere else.
const callback = (r: LinkRequest, q: Record<string, string>) => `http://127.0.0.1:${r.port}/callback?${new URLSearchParams({ ...q, state: r.state })}`;

/** The signed-in person approves (or turns down) signing the app in to their account: where to send the browser. */
export async function decideDeviceLink(raw: Parameters<typeof cleanLinkRequest>[0], approve: boolean, user: UserRow, client: Client): Promise<{ redirect: string }> {
  const r = cleanLinkRequest(raw);
  if (!approve) return { redirect: callback(r, { error: "denied" }) };
  await assertCanSignIn(user, client, "password");
  const code = newToken();
  const now = Date.now();
  await run(
    "INSERT INTO device_links (id, challenge, user_id, name, ip, user_agent, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    sha256(code),
    r.challenge,
    user.id,
    r.name,
    client.ip,
    client.userAgent.slice(0, 300),
    now,
    now + CODE_MINUTES * 60_000,
  );
  await audit("auth.device_link", { actor: user.id, target: user.id, ip: client.ip, detail: { device: r.name } });
  return { redirect: callback(r, { code }) };
}

interface LinkRow {
  id: string;
  challenge: string;
  user_id: string;
  expires_at: number;
}

const ended = () => new AccountError("This sign-in has ended. Sign in again from the app.", 410);

/** The app trades the code and its verifier for a product session (30 days idle, 90 at most), listed under the account's devices. */
export async function redeemDeviceLink(code: unknown, verifier: unknown, client: Client): Promise<{ token: string; user: ReturnType<typeof toPublic> }> {
  if (typeof code !== "string" || code.length > 100 || typeof verifier !== "string" || verifier.length < 43 || verifier.length > 128) {
    throw new AccountError("Not a sign-in code.", 400);
  }
  const id = sha256(code);
  const row = await get<LinkRow>("SELECT id, challenge, user_id, expires_at FROM device_links WHERE id = ?", id);
  // Claimed by deleting it, whatever comes next: a code is tried once, so a wrong verifier can't be retried.
  if (!row || !(await run("DELETE FROM device_links WHERE id = ?", id))) throw ended();
  if (row.expires_at < Date.now()) throw ended();
  const a = Buffer.from(sha256(verifier));
  const b = Buffer.from(row.challenge);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw ended();
  const user = await getUser(row.user_id);
  if (!user) throw ended();
  await assertCanSignIn(user, client, "password");
  const token = await startSession(user, client, "desktop");
  return { token, user: toPublic(user) };
}
