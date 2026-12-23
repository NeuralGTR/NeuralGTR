/**
 * A paired device as the desktop app keeps it (docs/product/phone.md, docs/product/remote.md), and what each access
 * level may do. The main process stores the list encrypted with the OS keychain; the agent host connects each one
 * through its relay.
 */

import type { HostCommand } from "@/lib/agent/protocol";

import type { PairingUse } from "./channel";
import { cleanGuestTerms, MAX_GUESTS, type GuestTerms } from "./guests";
import { translator } from "@/lib/i18n/core";

/**
 * What a paired device may do, chosen per device when it pairs and changeable later:
 * - `watch`: sees sessions and running turns, nothing else.
 * - `steer`: also answers approvals, steers and stops turns the computer started.
 * - `full`: works in Code as if at the computer (docs/product/remote.md): starts sessions and turns in the projects
 *   already added, with the project's own sandbox and permission settings, which the computer re-checks on every
 *   command (lib/pairing/remote-guard.ts). It still can't add projects, change the sandbox, use the terminal,
 *   computer access, hooks or MCP settings, import sessions or touch automations.
 */
export type Access = "watch" | "steer" | "full";
export const ACCESS_LEVELS: readonly Access[] = ["watch", "steer", "full"];

export interface PhonePairing {
  id: string;
  /** What the device called itself when it joined (its browser), editable later. */
  name: string;
  /** The relay's origin, e.g. https://neuralgtr.example. */
  relay: string;
  room: string;
  /** The shared AES-GCM key, raw base64url. Never leaves the main process and the agent host. */
  key: string;
  createdAt: number;
  access: Access;
  /** Pairings saved before access levels: off = watch, on = steer. Read by `accessOf` only. */
  canAct?: boolean;
  /** Notifications the phone turned on (docs/product/phone.md#notifications): its push subscription. */
  push?: PushTarget;
  /** Made through the account (docs/product/remote.md#pairing-through-your-account), not from a scanned link. */
  via?: "account";
  /**
   * What it is for; unset is Code. A `models` pairing reaches this computer's local models and nothing else
   * (docs/product/local-anywhere.md): its `access` is never read.
   */
  use?: PairingUse;
  /**
   * Someone other than the owner, let in by an invite link (docs/product/local-anywhere.md#sharing-with-other-people):
   * a `models` pairing with the terms the owner set. Guests are listed and counted apart from the owner's own devices.
   */
  guest?: GuestTerms;
}

export const pairingUse = (p: Pick<PhonePairing, "use">): PairingUse => (p.use === "models" ? "models" : "code");

/** Which list a pairing is counted in: the owner's Code devices, the owner's models devices, or guests. */
export const pairingGroup = (p: Pick<PhonePairing, "use" | "guest">): PairingUse | "guest" => (p.guest && pairingUse(p) === "models" ? "guest" : pairingUse(p));

/** A pairing's VAPID key (RFC 8292): the public key as browsers take it (65 bytes) and the private scalar, base64url. */
export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

/** Where to push to a phone: its subscription (endpoint and keys) and the pairing's own VAPID key, which it signed up with. */
export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
  vapid: VapidKeys;
}

/** The phone↔computer messages about notifications, beside agent-protocol/v1 on the pairing's channel. */
export type PushRequest = { push: "key" } | { push: "subscribe"; endpoint: string; p256dh: string; auth: string } | { push: "off" };
export type PushReply = { push: "key"; key: string } | { push: "saved"; on: boolean } | { push: "error"; error: string };

/** A stored pairing's access, also for pairings saved before access levels (never more than they had). */
export function accessOf(p: Pick<PhonePairing, "access" | "canAct">): Access {
  if (p.access && ACCESS_LEVELS.includes(p.access)) return p.access;
  return p.canAct ? "steer" : "watch";
}

/**
 * Least access for `steer`: a device answers and steers turns the computer started; it never starts one, changes a
 * session's settings, deletes, rewinds, imports or touches automations, so a lost phone can't make the agent do new work.
 */
export const PHONE_COMMANDS: ReadonlySet<HostCommand["type"]> = new Set(["session.steer", "session.answer", "session.stop"]);
export const WATCH_ONLY: ReadonlySet<HostCommand["type"]> = new Set();
/** `full`: every session command; never `sessions.import` (it writes whole sessions) or automations (they run unattended). */
export const FULL_COMMANDS: ReadonlySet<HostCommand["type"]> = new Set([
  "session.create",
  "session.delete",
  "session.set",
  "session.send",
  "session.steer",
  "session.stop",
  "session.stop-subagent",
  "session.answer",
  "session.approve-plan",
  "session.rewind",
  "session.redo",
  "session.compact",
]);

export function commandsFor(access: Access): ReadonlySet<HostCommand["type"]> {
  return access === "full" ? FULL_COMMANDS : access === "steer" ? PHONE_COMMANDS : WATCH_ONLY;
}

/**
 * The desktop calls a `full` device may make, for what the Code workspace shows (projects, instructions, the files to `@` mention, worktrees,
 * changes, skills). The desktop's main process checks the same list again (desktop/src/code/host.ts callFromRemote).
 * Left out on purpose: the terminal, adding or removing projects, revealing or opening files, the sandbox and network
 * switches, editing skills, hooks and MCP servers, computer access and stopping a tool call by id.
 */
export const REMOTE_CALLS: ReadonlySet<string> = new Set([
  // The computer's model list (its own servers and connections), answered by the agent host itself.
  "code:models",
  "code:projects",
  "code:info",
  "code:instructions",
  "code:files",
  "code:custom",
  "code:agents",
  "code:command",
  "code:command-run",
  "code:skill-get",
  "code:worktree-status",
  "code:worktree-create",
  "code:worktree-merge",
  "code:worktree-remove",
  "code:diff-since",
  "code:commit",
  "code:tool",
]);
/** `code:tool` from a remote device runs only these, all read-only (the workspace's file list, changes and status). */
export const REMOTE_TOOLS: ReadonlySet<string> = new Set(["git_status", "git_diff", "glob", "read_file", "list_dir", "skill"]);

/** A call a remote device may make: its channel is listed, and a `code:tool` call names a read-only tool. */
export function remoteCallAllowed(channel: string, arg: unknown): boolean {
  if (!REMOTE_CALLS.has(channel)) return false;
  if (channel !== "code:tool") return true;
  const name = (arg as { name?: unknown } | null)?.name;
  return typeof name === "string" && REMOTE_TOOLS.has(name);
}

/** A stored or new pairing, checked; pairings saved before access levels keep what they had (canAct: steer, else watch). */
export function cleanPairing(p: unknown): PhonePairing | null {
  const x = p as (Partial<PhonePairing> & { canAct?: unknown }) | null;
  if (!x || typeof x.id !== "string" || typeof x.name !== "string" || typeof x.relay !== "string" || typeof x.room !== "string" || typeof x.key !== "string") return null;
  const access: Access = x.access && ACCESS_LEVELS.includes(x.access) ? x.access : x.canAct === true ? "steer" : "watch";
  const push = cleanPushTarget(x.push);
  const guest = x.use === "models" ? cleanGuestTerms(x.guest) : null;
  return {
    id: x.id,
    name: x.name,
    relay: x.relay,
    room: x.room,
    key: x.key,
    createdAt: typeof x.createdAt === "number" ? x.createdAt : 0,
    access,
    ...(push ? { push } : {}),
    ...(x.via === "account" ? { via: "account" as const } : {}),
    ...(x.use === "models" ? { use: "models" as const } : {}),
    ...(guest ? { guest } : {}),
  };
}

export function cleanPushTarget(v: unknown): PushTarget | null {
  const t = v as Partial<PushTarget> | null | undefined;
  const str = (x: unknown) => typeof x === "string" && x.length > 0 && x.length < 2048;
  if (!t || !str(t.endpoint) || !str(t.p256dh) || !str(t.auth) || !t.vapid || !str(t.vapid.publicKey) || !str(t.vapid.privateKey)) return null;
  return { endpoint: t.endpoint!, p256dh: t.p256dh!, auth: t.auth!, vapid: { publicKey: t.vapid.publicKey, privateKey: t.vapid.privateKey } };
}

/** A pairing link stays open this long for a device to scan it. */
export const PAIRING_TTL_MS = 10 * 60_000;
/** Devices one computer keeps paired, for Code and for its local models each. */
export const MAX_PHONES = 10;

/**
 * What a browser signed in to the same account gets when it asks through the account
 * (docs/product/remote.md#asking-once): `ask` shows the computer's native question; an access level lets it in with
 * that access without asking (the computer then shows a notification). Changed in Settings → Code → Phones and
 * browsers, or by ticking "Don't ask again" in the question.
 */
export type AccountTrust = "ask" | Access;
export const ACCOUNT_TRUSTS: readonly AccountTrust[] = ["ask", ...ACCESS_LEVELS];

/**
 * What the computer does with a browser that proved it has the account's offer: let it in with `access`, ask the
 * person, or turn it down because the list is full of pairings it can't replace. A browser that lost its pairing
 * (cleared site data, another profile) joins anew, so with the list full the oldest pairing made through the account
 * is replaced (`dropFor`), never one made from a scanned link.
 */
export function lobbyDecision(trust: AccountTrust, list: readonly PhonePairing[]): { kind: "allow"; access: Access } | { kind: "ask" } | { kind: "refuse" } {
  if (list.length >= MAX_PHONES && !list.some((p) => p.via === "account")) return { kind: "refuse" };
  return trust === "ask" ? { kind: "ask" } : { kind: "allow", access: trust };
}

/**
 * The list with `p` added; when its group is full, the oldest of that group made through the account makes room, else
 * the oldest one. A guest never replaces another guest: the owner removes one first.
 */
export function addPairing(list: readonly PhonePairing[], p: PhonePairing): PhonePairing[] {
  const group = pairingGroup(p);
  const same = list.filter((x) => pairingGroup(x) === group).sort((a, b) => a.createdAt - b.createdAt);
  if (group === "guest") {
    if (same.length >= MAX_GUESTS) throw new Error(translator("anywhere")("errors.tooManyGuests", { max: MAX_GUESTS }));
    return [...list, p];
  }
  if (same.length < MAX_PHONES) return [...list, p];
  const old = same.find((x) => x.via === "account") ?? same[0];
  return [...list.filter((x) => x !== old), p];
}

/** Whether a browser of the same account gets this computer's local models without asking (docs/product/local-anywhere.md#through-your-account). */
export type ModelsTrust = "ask" | "allow";
