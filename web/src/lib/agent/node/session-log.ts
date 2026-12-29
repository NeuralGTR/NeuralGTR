/**
 * Durable Code sessions (docs/product/agent-host.md#session-logs): each session is an append-only log of events, one
 * JSON object per line, instead of a file rewritten on every save. A save appends only what changed since the last one:
 * items added or changed, items dropped (a rewind), and the session's other fields. Replaying the lines rebuilds the
 * session, so a crash mid-write loses at most the last, half-written line, and a reader (`ngtr log --follow`) reads
 * only the bytes that were added.
 *
 * The log starts with a snapshot of the whole session and starts over with a new one when it has grown well past the
 * session's own size (the old log is replaced in one rename), so a long session's file doesn't grow without end.
 *
 * Pure (no file system): the store in ./file-store.ts does the reading and appending.
 */

import type { AgentItem } from "../loop";
import type { CodeSession } from "../protocol";

export type LogEvent =
  /** The whole session: the first line of a log. */
  | { t: "snapshot"; at: number; session: CodeSession }
  /** An item added or changed; `after` is the id of the item before it (null: first), so order survives inserts. */
  | { t: "item"; at: number; item: AgentItem; after: string | null }
  /** Items removed (a rewind, a reply joined into the one before it). */
  | { t: "drop"; at: number; ids: string[] }
  /** The session's other fields that changed (title, mode, todos, goal, ...); a field set to null was removed. */
  | { t: "meta"; at: number; change: Record<string, unknown> };

/** What was last written for a session, to work out what the next save adds. */
export interface Written {
  items: Map<string, string>;
  order: string[];
  meta: Record<string, string>;
  /** Bytes in the log, and bytes of the session as one snapshot when the log was last started. */
  bytes: number;
  base: number;
}

/** A log longer than this many times its session (and past this size) starts over with a snapshot. */
const GROWTH = 4;
const MIN_RESTART = 256 * 1024;

const metaOf = (s: CodeSession): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(s)) if (k !== "items" && v !== undefined) out[k] = JSON.stringify(v);
  return out;
};

/** What a session looks like once written whole. */
export function written(s: CodeSession, bytes: number): Written {
  return { items: new Map(s.items.map((it) => [it.id, JSON.stringify(it)])), order: s.items.map((it) => it.id), meta: metaOf(s), bytes, base: bytes };
}

const line = (e: LogEvent) => `${JSON.stringify(e)}\n`;

/**
 * The lines to write for `s`: appended to the log (`restart: false`), or a new log made of one snapshot when there is
 * none yet or the log has grown too long (`restart: true`). Also returns what is then written.
 */
export function nextWrite(prev: Written | undefined, s: CodeSession, at: number): { text: string; restart: boolean; written: Written } {
  const snapshot = () => {
    const text = line({ t: "snapshot", at, session: s });
    return { text, restart: true, written: written(s, Buffer.byteLength(text)) };
  };
  if (!prev || (prev.bytes > MIN_RESTART && prev.bytes > prev.base * GROWTH)) return snapshot();
  const events: LogEvent[] = [];
  const ids = new Set(s.items.map((it) => it.id));
  const dropped = prev.order.filter((id) => !ids.has(id));
  if (dropped.length) events.push({ t: "drop", at, ids: dropped });
  // An item is written when it is new, changed, or no longer after the same item as before (an insert moved it).
  const prevAfter = new Map(prev.order.filter((id) => ids.has(id)).map((id, i, kept) => [id, i ? kept[i - 1] : null]));
  const items = new Map(prev.items);
  s.items.forEach((it, i) => {
    const json = JSON.stringify(it);
    const after = i ? s.items[i - 1].id : null;
    if (items.get(it.id) !== json || prevAfter.get(it.id) !== after) events.push({ t: "item", at, item: it, after });
    items.set(it.id, json);
  });
  for (const id of dropped) items.delete(id);
  const meta = metaOf(s);
  const change: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) if (prev.meta[k] !== v) change[k] = JSON.parse(v) as unknown;
  for (const k of Object.keys(prev.meta)) if (!(k in meta)) change[k] = null;
  if (Object.keys(change).length) events.push({ t: "meta", at, change });
  const text = events.map(line).join("");
  return { text, restart: false, written: { items, order: s.items.map((it) => it.id), meta, bytes: prev.bytes + Buffer.byteLength(text), base: prev.base } };
}

/** Applies one event to a session being replayed. */
export function applyLogEvent(s: CodeSession | null, e: LogEvent): CodeSession | null {
  if (e.t === "snapshot") return e.session;
  if (!s) return null;
  if (e.t === "drop") {
    const gone = new Set(e.ids);
    return { ...s, items: s.items.filter((it) => !gone.has(it.id)) };
  }
  if (e.t === "meta") {
    const next = { ...s } as Record<string, unknown>;
    for (const [k, v] of Object.entries(e.change)) {
      if (k === "id" || k === "items") continue;
      if (v === null) delete next[k];
      else next[k] = v;
    }
    return next as unknown as CodeSession;
  }
  const items = s.items.filter((it) => it.id !== e.item.id);
  const at = e.after === null ? 0 : items.findIndex((it) => it.id === e.after) + 1;
  items.splice(at > 0 || e.after === null ? at : items.length, 0, e.item);
  return { ...s, items };
}

/** Reads a log's lines into events; a line that doesn't parse (the last one, cut off by a crash) ends the replay. */
export function readLog(text: string): LogEvent[] {
  const out: LogEvent[] = [];
  for (const l of text.split("\n")) {
    if (!l) continue;
    try {
      const e = JSON.parse(l) as LogEvent;
      if (!e || typeof e !== "object" || typeof e.t !== "string") break;
      out.push(e);
    } catch {
      break;
    }
  }
  return out;
}

/** The session a log describes, or null when it doesn't start with a snapshot. */
export const replayLog = (text: string): CodeSession | null => readLog(text).reduce<CodeSession | null>(applyLogEvent, null);
