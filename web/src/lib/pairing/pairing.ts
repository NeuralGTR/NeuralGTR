/**
 * A paired phone as the desktop app keeps it (docs/product/phone.md), and what a phone may do. The main process
 * stores the list encrypted with the OS keychain; the agent host connects each one through its relay.
 */

import type { HostCommand } from "@/lib/agent/protocol";

export interface PhonePairing {
  id: string;
  /** What the phone called itself when it joined (its browser), editable later. */
  name: string;
  /** The relay's origin, e.g. https://neuralgtr.example. */
  relay: string;
  room: string;
  /** The shared AES-GCM key, raw base64url. Never leaves the main process and the agent host. */
  key: string;
  createdAt: number;
  /** Off: the phone only watches. On: it may also answer approvals, steer and stop running turns. */
  canAct: boolean;
}

/**
 * What a paired phone may send to the host when it can act. Least access: a phone answers and steers turns that
 * the computer started; it never starts one, changes a session's settings, deletes, rewinds, imports or touches
 * automations, so a lost phone can't make the agent do new work.
 */
export const PHONE_COMMANDS: ReadonlySet<HostCommand["type"]> = new Set(["session.steer", "session.answer", "session.stop"]);
export const WATCH_ONLY: ReadonlySet<HostCommand["type"]> = new Set();

/** A pairing link stays open this long for a phone to scan it. */
export const PAIRING_TTL_MS = 10 * 60_000;
/** Phones one computer keeps paired. */
export const MAX_PHONES = 10;
