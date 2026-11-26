import "server-only";

/**
 * Signing NeuralGTR Desktop in from the browser (docs/product/desktop.md#signing-in), the way device sign-ins work on
 * TVs and command-line tools (RFC 8628): the app asks for a link and gets a secret device code and a short user code,
 * opens this site in the browser where the person is (or gets) signed in, and polls with the device code. The person
 * checks that the code on the page matches the one in the app and approves; the next poll gets a normal product
 * session for the app. Only the hash of the device code is stored, a link lasts ten minutes and is used once.
 */

import { randomInt } from "node:crypto";

import { AccountError, audit, toPublic, type Client, type UserRow } from "./core";
import { newToken, sha256 } from "./crypto";
import { get, run } from "./db";
import { assertCanSignIn, startSession } from "./auth";
import { getUser } from "./users";

export const LINK_MINUTES = 10;
/** Seconds between polls the app is asked to keep. */
export const POLL_SECONDS = 3;
/** No vowels or look-alike characters: no words, nothing to misread (20^8 codes). */
const ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";

function userCode(): string {
  let s = "";
  for (let i = 0; i < 8; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** A typed code in any case, with or without the dash or spaces: null when it can't be one. */
export function cleanUserCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.toUpperCase().replace(/[\s-]/g, "");
  if (s.length !== 8 || [...s].some((c) => !ALPHABET.includes(c))) return null;
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

const cleanName = (raw: unknown) => (typeof raw === "string" ? raw.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 60) : "") || "NeuralGTR Desktop";

export interface StartedLink {
  deviceCode: string;
  userCode: string;
  expiresAt: number;
  interval: number;
}

export async function startDeviceLink(name: unknown, client: Client): Promise<StartedLink> {
  const deviceCode = newToken();
  const now = Date.now();
  const expiresAt = now + LINK_MINUTES * 60_000;
  // A clash of user codes is one in billions; the unique column refuses it and the next try differs.
  for (let attempt = 0; ; attempt++) {
    const code = userCode();
    try {
      await run(
        "INSERT INTO device_links (id, user_code, name, ip, user_agent, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        sha256(deviceCode),
        code,
        cleanName(name),
        client.ip,
        client.userAgent.slice(0, 300),
        now,
        expiresAt,
      );
      return { deviceCode, userCode: code, expiresAt, interval: POLL_SECONDS };
    } catch (e) {
      if (attempt >= 2) throw e;
    }
  }
}

interface LinkRow {
  id: string;
  user_code: string;
  name: string;
  ip: string;
  created_at: number;
  expires_at: number;
  status: "pending" | "approved" | "denied";
  user_id: string | null;
}

/** What the approval page shows about a pending link, or 404. */
export async function pendingLink(rawCode: unknown): Promise<{ code: string; name: string; createdAt: number; expiresAt: number }> {
  const code = cleanUserCode(rawCode);
  const row = code ? await get<LinkRow>("SELECT * FROM device_links WHERE user_code = ?", code) : undefined;
  if (!row || row.status !== "pending" || row.expires_at < Date.now()) throw new AccountError("That code isn't valid any more. Start signing in again in the app.", 404);
  return { code: row.user_code, name: row.name, createdAt: row.created_at, expiresAt: row.expires_at };
}

/** The signed-in person approves (or turns down) the link with this code, for their own account. */
export async function decideDeviceLink(rawCode: unknown, approve: boolean, user: UserRow, client: Client): Promise<void> {
  const link = await pendingLink(rawCode);
  // Only a pending link changes, so two tabs approving at once can't hand it to two accounts.
  const changed = await run(
    "UPDATE device_links SET status = ?, user_id = ? WHERE user_code = ? AND status = 'pending' AND expires_at >= ?",
    approve ? "approved" : "denied",
    user.id,
    link.code,
    Date.now(),
  );
  if (!changed) throw new AccountError("That code isn't valid any more. Start signing in again in the app.", 404);
  await audit(approve ? "auth.device_link" : "auth.device_link_denied", { actor: user.id, target: user.id, ip: client.ip, detail: { device: link.name } });
}

export type PollResult = { status: "pending" } | { status: "denied" } | { status: "approved"; token: string; user: ReturnType<typeof toPublic> };

/**
 * The app's poll. An approved link becomes a session once and is deleted; a denied or expired one is deleted and
 * reported. The session is an ordinary product session (30 days idle, 90 at most), listed under the account's devices.
 */
export async function pollDeviceLink(deviceCode: unknown, client: Client): Promise<PollResult> {
  if (typeof deviceCode !== "string" || deviceCode.length > 100) throw new AccountError("Not a sign-in link.", 400);
  const id = sha256(deviceCode);
  const row = await get<LinkRow>("SELECT * FROM device_links WHERE id = ?", id);
  if (!row) throw new AccountError("This sign-in link has ended. Start again.", 410);
  if (row.expires_at < Date.now()) {
    await run("DELETE FROM device_links WHERE id = ?", id);
    throw new AccountError("This sign-in link has ended. Start again.", 410);
  }
  if (row.status === "pending") return { status: "pending" };
  // Claimed by deleting it: a second poll racing this one finds nothing.
  if (!(await run("DELETE FROM device_links WHERE id = ?", id))) throw new AccountError("This sign-in link has ended. Start again.", 410);
  if (row.status === "denied") return { status: "denied" };
  const user = row.user_id ? await getUser(row.user_id) : undefined;
  if (!user) throw new AccountError("This sign-in link has ended. Start again.", 410);
  await assertCanSignIn(user, client, "password");
  const token = await startSession(user, client, "desktop");
  return { status: "approved", token, user: toPublic(user) };
}
