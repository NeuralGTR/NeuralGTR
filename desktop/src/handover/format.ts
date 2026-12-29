/**
 * What the two apps say to each other while the Electron app's data is handed over (docs/product/desktop-core.md#from-the-electron-app):
 * lines of JSON, each item's bytes in parts, and a last line that counts and hashes what came before. No secret is ever in it.
 */

import { createHash } from "node:crypto";

import { ITEM_KINDS, WHYS, type Why } from "@/lib/handover/items";

export const HANDOVER_VERSION = 1;
/** What the window keeps (web/src/lib/handover), remote MCP servers without their secrets, and NeuralGTR Code's data. */
export const KINDS = [...ITEM_KINDS, "servers", "code"] as const;
export type Kind = (typeof KINDS)[number];

/** Something that didn't come over. `name` is the user's own name for it, when it has one. */
export interface Missed {
  kind: Kind;
  name?: string;
  why: Why;
}
const WHATS = ["account", "plan", "provider", "search", "server", "model", "own", "engine", "mlx"] as const;
/**
 * What the user signs in to, types a key for or gets again. `model`: a local model, `own`: one of the user's own on top of
 * another, `engine`: a GPU engine for them, `mlx`: Apple's.
 */
export interface Again {
  what: (typeof WHATS)[number];
  name: string;
}

/** One thing to hand over. `bytes` is read once, a piece at a time; when it fails the item is named as left out. */
export interface Item {
  kind: Kind;
  id: string;
  name?: string;
  bytes: () => AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
}

export type Line =
  | { t: "hello"; v: number }
  /** `chats`: how many of them are chats, when it is known. */
  | { t: "plan"; items: number; chats?: number }
  | { t: "part"; kind: Kind; id: string; last: boolean; data: string }
  | ({ t: "missed"; id: string } & Missed)
  | ({ t: "again" } & Again)
  | { t: "end"; items: number; sha256: string };

/** Why nothing came over. */
export type Failure = "refused" | "expired" | "cut" | "changed" | "version" | "full" | "other";
export class HandoverError extends Error {
  constructor(readonly why: Failure) {
    super(`The handover ended: ${why}`);
  }
}

export const PART_BYTES = 192 * 1024;
export const MAX_ITEM_BYTES = 1024 * 1024 * 1024;
const MAX_LINE = 512 * 1024;
const MAX_NAME = 300;

const text = (v: unknown, most = MAX_NAME): v is string => typeof v === "string" && v.length > 0 && v.length <= most;
const kind = (v: unknown): v is Kind => (KINDS as readonly unknown[]).includes(v);
const whole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** A line as it is meant, or an error: it may be from any program of the user's. */
export function readLine(line: string): Line {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(line) as Record<string, unknown>;
  } catch {
    throw new HandoverError("changed");
  }
  const ok =
    v && typeof v === "object"
      ? v.t === "hello"
        ? whole(v.v)
        : v.t === "plan"
          ? whole(v.items) && (v.chats === undefined || whole(v.chats))
          : v.t === "part"
            ? kind(v.kind) && text(v.id) && typeof v.last === "boolean" && typeof v.data === "string"
            : v.t === "missed"
              ? kind(v.kind) && text(v.id) && (v.name === undefined || text(v.name)) && (WHYS as readonly unknown[]).includes(v.why)
              : v.t === "again"
                ? (WHATS as readonly unknown[]).includes(v.what) && typeof v.name === "string" && v.name.length <= MAX_NAME
                : v.t === "end" && whole(v.items) && text(v.sha256)
      : false;
  if (!ok) throw new HandoverError("changed");
  return v as unknown as Line;
}

/** The lines of a stream. One that never ends is an error, and what is after the last line break isn't a line. */
export async function* linesOf(from: AsyncIterable<Uint8Array>, most = MAX_LINE): AsyncGenerator<string> {
  let rest: Buffer[] = [];
  let held = 0;
  for await (const chunk of from) {
    let left = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    for (let at = left.indexOf(10); at >= 0; at = left.indexOf(10)) {
      if (held + at > most) throw new HandoverError("changed");
      yield Buffer.concat([...rest, left.subarray(0, at)]).toString("utf8");
      rest = [];
      held = 0;
      left = left.subarray(at + 1);
    }
    if (left.length) rest.push(left);
    held += left.length;
    if (held > most) throw new HandoverError("changed");
  }
}

/** Counts and hashes lines the same way at both ends. */
export function seal() {
  const hash = createHash("sha256");
  let items = 0;
  return {
    add(line: string, isItem: boolean): void {
      hash.update(line).update("\n");
      if (isItem) items++;
    },
    end: (): Extract<Line, { t: "end" }> => ({ t: "end", items, sha256: hash.copy().digest("hex") }),
  };
}

export const jsonItem = (k: Kind, id: string, value: unknown, name?: string): Item => ({ kind: k, id, name: shortName(name), bytes: () => [Buffer.from(JSON.stringify(value))] });
export const shortName = (name: string | undefined): string | undefined => name?.slice(0, 120) || undefined;

export interface Source {
  /** How many items there will be, for the progress; 0 when that isn't known. */
  count: number;
  chats?: number;
  items: AsyncIterable<Item>;
  missed: Missed[];
  again: Again[];
}

/** Everything `source` has, as lines. A part that can't be read leaves its whole item out. */
export async function* linesFrom(source: Source): AsyncGenerator<string> {
  const sealed = seal();
  const say = (l: Line, isItem = false): string => {
    const line = JSON.stringify(l);
    sealed.add(line, isItem);
    return line;
  };
  yield say({ t: "hello", v: HANDOVER_VERSION });
  yield say({ t: "plan", items: source.count, chats: source.chats });
  for (const a of source.again) yield say({ t: "again", what: a.what, name: a.name.slice(0, MAX_NAME) });
  for await (const item of source.items) {
    // The other end takes no longer ones, and one odd item mustn't end everything.
    if (!text(item.id)) {
      yield say({ t: "missed", kind: item.kind, id: "-", name: item.name, why: "tooLarge" });
      continue;
    }
    let why: Why | null = null;
    let held: Buffer = Buffer.alloc(0);
    let size = 0;
    const part = (data: Buffer, last: boolean) => say({ t: "part", kind: item.kind, id: item.id, last, data: data.toString("base64") }, last);
    try {
      for await (const chunk of item.bytes()) {
        size += chunk.byteLength;
        if (size > MAX_ITEM_BYTES) {
          why = "tooLarge";
          break;
        }
        held = held.length ? Buffer.concat([held, chunk]) : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
        while (held.length > PART_BYTES) {
          yield part(held.subarray(0, PART_BYTES), false);
          held = held.subarray(PART_BYTES);
        }
      }
    } catch (e) {
      console.warn(`Not handed over, as it can't be read: ${item.kind}/${item.id}: ${e instanceof Error ? e.message : String(e)}`);
      why = "unreadable";
    }
    if (why) yield say({ t: "missed", kind: item.kind, id: item.id, name: item.name, why });
    else yield part(held, true);
  }
  // Known only now: what a reader came across on the way.
  for (const s of source.missed) yield say({ t: "missed", id: "-", kind: s.kind, name: shortName(s.name), why: s.why });
  yield JSON.stringify(sealed.end());
}
