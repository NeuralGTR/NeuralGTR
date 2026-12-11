import "server-only";

import { isRoom } from "@/lib/pairing/channel";

import { decryptWith, encryptWith } from "../sharing/crypto";
import { userKey } from "../sync/store";
import { AccountError } from "./core";
import { all, count, run } from "./db";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * Computers listed in an account for remote control (docs/product/remote.md#pairing-through-your-account). A signed-in
 * NeuralGTR Desktop lists itself with a pairing offer: a relay room and its public key, the same pair a QR code carries.
 * A browser signed in to the same account reads it and joins; the computer still asks in a native dialog before the
 * browser gets anything. Each row belongs to the session that wrote it, so signing the app out removes it.
 * Name, platform and offer are encrypted with the user's key, like synced data.
 */

export const MAX_COMPUTERS = 10;
/** A listed computer says it's on every 2 minutes (desktop/src/code/agent-host.ts); not heard from in this long, it's off. */
export const ONLINE_MS = 5 * 60_000;
const PLATFORMS = new Set(["darwin", "win32", "linux"]);
const ID = /^[A-Za-z0-9_-]{8,64}$/;
/** A raw P-256 public key (65 bytes) in base64url. */
const PUBLIC_KEY = /^[A-Za-z0-9_-]{87}$/;

export interface Computer {
  id: string;
  name: string;
  platform: string;
  room: string;
  key: string;
  /** Local Anywhere is on there (docs/product/local-anywhere.md): a browser may ask for its local models. */
  models: boolean;
  updatedAt: number;
  /** Heard from within ONLINE_MS: the app is open on it (or was, moments ago). */
  online: boolean;
}

type Listed = Omit<Computer, "updatedAt" | "online">;

/** The desktop's PUT body, checked, or a 400. */
export function cleanComputer(raw: unknown): Listed {
  const r = (raw ?? {}) as Record<string, unknown>;
  const bad = () => new AccountError("That isn't a computer NeuralGTR Desktop would list.", 400);
  if (typeof r.id !== "string" || !ID.test(r.id)) throw bad();
  if (typeof r.platform !== "string" || !PLATFORMS.has(r.platform)) throw bad();
  if (!isRoom(r.room) || typeof r.key !== "string" || !PUBLIC_KEY.test(r.key)) throw bad();
  const name = typeof r.name === "string" ? r.name.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 60) : "";
  return { id: r.id, name: name || "Computer", platform: r.platform, room: r.room, key: r.key, models: r.models === true };
}

const context = (userId: string, id: string) => `computer:${userId}:${id}`;

export async function listComputers(userId: string): Promise<Computer[]> {
  const rows = await all<{ id: string; data: string; updated_at: number }>(
    "SELECT id, data, updated_at FROM computers WHERE user_id = ? ORDER BY updated_at DESC",
    userId,
  );
  if (!rows.length) return [];
  const key = await userKey(userId);
  const now = Date.now();
  return rows.map((r) => ({
    // Listed by an app from before Local Anywhere: it has none.
    models: false,
    ...(JSON.parse(decryptWith(key, r.data, context(userId, r.id))) as Omit<Listed, "models">),
    id: r.id,
    updatedAt: Number(r.updated_at),
    online: now - Number(r.updated_at) < ONLINE_MS,
  }));
}

/** Lists (or updates) the computer under the session that sent it. */
export async function putComputer(userId: string, sessionId: string, raw: unknown): Promise<void> {
  const c = cleanComputer(raw);
  const others = await count("SELECT COUNT(*) AS n FROM computers WHERE user_id = ? AND id <> ?", userId, c.id);
  if (others >= MAX_COMPUTERS) throw new AccountError(errorText("accounts.tooManyComputers", { max: MAX_COMPUTERS }), 409);
  const data = encryptWith(await userKey(userId), JSON.stringify(c), context(userId, c.id));
  await run(
    `INSERT INTO computers (id, user_id, session_id, data, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (user_id, id) DO UPDATE SET session_id = excluded.session_id, data = excluded.data, updated_at = excluded.updated_at`,
    c.id,
    userId,
    sessionId,
    data,
    Date.now(),
  );
}

export async function removeComputer(userId: string, id: string): Promise<void> {
  await run("DELETE FROM computers WHERE user_id = ? AND id = ?", userId, id);
}
