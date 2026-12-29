import "server-only";

import { randomInt } from "node:crypto";

import { cleanHandoff, HANDOFF_TTL_MS, type HandoffPayload } from "@/lib/agent/handoff";
import { translator } from "@/lib/i18n/core";

import { AccountError } from "./accounts/core";

const errorText = translator("errors");

/**
 * Chats handed to ngtr (docs/product/web.md#continue-in-code): the first message of the Code session, left by a
 * browser or the extension under a short code, taken once by `ngtr --from-chat <code>` signed in to the same account.
 * Kept in this process's memory only (one web process, docs/operations/hosting.md), for HANDOFF_TTL_MS, never written
 * to the database or a log. A code works only for the account that made it, and only once.
 */

/** Open hand-offs per account: a new one past this drops the oldest. */
export const MAX_PER_USER = 5;
/** Every account's together, so a flood can't fill the server's memory (each is at most HANDOFF_BYTES_MAX). */
export const MAX_TOTAL = 200;

interface Held {
  userId: string;
  payload: HandoffPayload;
  expiresAt: number;
}

const held = new Map<string, Held>();
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function sweep(now: number) {
  for (const [code, h] of held) if (h.expiresAt <= now) held.delete(code);
}

function newCode(): string {
  const pick = () => Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  for (;;) {
    const code = `${pick()}-${pick()}`;
    if (!held.has(code)) return code;
  }
}

/** Keeps a hand-off for `userId`; its code and when it expires. A body that isn't a hand-off is a 400. */
export function putHandoff(userId: string, raw: unknown): { code: string; expiresAt: number } {
  const payload = cleanHandoff(raw);
  if (!payload) throw new AccountError(errorText("handoff.invalid"), 400);
  const now = Date.now();
  sweep(now);
  const mine = [...held].filter(([, h]) => h.userId === userId).sort((a, b) => a[1].expiresAt - b[1].expiresAt);
  for (const [code] of mine.slice(0, Math.max(0, mine.length - MAX_PER_USER + 1))) held.delete(code);
  if (held.size >= MAX_TOTAL) throw new AccountError(errorText("handoff.busy"), 503);
  const code = newCode();
  const expiresAt = now + HANDOFF_TTL_MS;
  held.set(code, { userId, payload, expiresAt });
  return { code, expiresAt };
}

/** Takes the hand-off under `code` for `userId`, once; a code that is unknown, expired or someone else's is a 404. */
export function takeHandoff(userId: string, code: string): HandoffPayload {
  sweep(Date.now());
  const h = held.get(code);
  // Another account's code reads exactly like an unknown one, and stays there for its owner.
  if (!h || h.userId !== userId) throw new AccountError(errorText("handoff.notFound"), 404);
  held.delete(code);
  return h.payload;
}
