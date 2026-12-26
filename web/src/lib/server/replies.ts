import "server-only";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * Replies that keep going without the browser (docs/product/web.md#background-replies). A reply's stream
 * is read to the end here whatever happens to the request that started it, and kept in memory,
 * so closing or reloading the tab, or opening the chat in another tab, never stops it: any tab
 * can follow it again (`follow`) from the start. Only the stop button ends one early (`stopReply`).
 *
 * Kept in this server's memory only, never written anywhere, and dropped soon after the reply
 * ends (`KEEP_MS`). Each reply is reachable by its id, a random UUID the browser makes, and,
 * for a signed-in user, only by that user.
 */

/** How long a finished reply stays to be picked up by a tab that missed the end. */
export const KEEP_MS = 10 * 60_000;
/** Longest a reply may run before it is stopped (a stuck model server). */
export const MAX_RUN_MS = 60 * 60_000;
/** Most bytes kept of one reply; past that its followers are cut off (the start is gone). */
export const MAX_BYTES = 8 * 1024 * 1024;
/** Most replies held at once; the oldest finished ones go first. */
export const MAX_REPLIES = 500;

/** The event that ends a reply whose model server broke off (lib/chat/sse.ts); the blank line first ends an event cut in half. */
const CUT = new TextEncoder().encode('\n\ndata: {"neuralgtr":{"cut":true}}\n\n');

interface Run {
  owner: string | null;
  chunks: Uint8Array[];
  bytes: number;
  done: boolean;
  /** Bytes past MAX_BYTES were not kept: no one can follow from the start any more. */
  overflow: boolean;
  stop: AbortController;
  listeners: Set<() => void>;
  endedAt: number;
}

const runs = new Map<string, Run>();

export const validReplyId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9-]{16,64}$/.test(id);

function prune(now = Date.now()) {
  for (const [id, r] of runs) if (r.done && now - r.endedAt > KEEP_MS) runs.delete(id);
  if (runs.size <= MAX_REPLIES) return;
  const finished = [...runs].filter(([, r]) => r.done).sort((a, b) => a[1].endedAt - b[1].endedAt);
  for (const [id] of finished.slice(0, runs.size - MAX_REPLIES)) runs.delete(id);
}

/**
 * Starts keeping reply `id`: `source` is read to the end here, whoever is listening. `stop` is the
 * controller the reply's upstream calls use; `stopReply` (or MAX_RUN_MS) aborts it. Returns false
 * when the id is taken.
 */
export function startReply(id: string, owner: string | null, source: ReadableStream<Uint8Array>, stop: AbortController): boolean {
  prune();
  if (runs.has(id)) return false;
  const run: Run = { owner, chunks: [], bytes: 0, done: false, overflow: false, stop, listeners: new Set(), endedAt: 0 };
  runs.set(id, run);
  const notify = () => run.listeners.forEach((fn) => fn());
  const keep = (value: Uint8Array) => {
    if (run.bytes + value.byteLength > MAX_BYTES) run.overflow = true;
    else {
      run.chunks.push(value);
      run.bytes += value.byteLength;
    }
  };
  const timer = setTimeout(() => stop.abort(), MAX_RUN_MS);
  void (async () => {
    const reader = source.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        keep(value);
        notify();
      }
    } catch {
      // Stopped: what came so far is the reply. Broken off: the same, and whoever follows it is told.
      if (!stop.signal.aborted) keep(CUT);
    } finally {
      clearTimeout(timer);
      run.done = true;
      run.endedAt = Date.now();
      notify();
    }
  })();
  return true;
}

/** Reply `id` from its first byte, then live until it ends; null when it is unknown or not `owner`'s. */
export function follow(id: string, owner: string | null, from = 0): ReadableStream<Uint8Array> | null {
  const run = runs.get(id);
  if (!run || (run.owner && run.owner !== owner) || run.overflow || from > run.bytes) return null;
  let sent = 0;
  // Bytes the follower has already (a dropped connection going on where it broke off).
  let skip = from;
  let wake: (() => void) | null = null;
  const listener = () => {
    const w = wake;
    wake = null;
    w?.();
  };
  const leave = () => run.listeners.delete(listener);
  return new ReadableStream<Uint8Array>({
    start() {
      run.listeners.add(listener);
    },
    async pull(controller) {
      for (;;) {
        if (run.overflow) {
          leave();
          return controller.error(new Error(errorText("replies.tooLong")));
        }
        if (sent < run.chunks.length) {
          const chunk = run.chunks[sent++];
          if (skip >= chunk.length) {
            skip -= chunk.length;
            continue;
          }
          controller.enqueue(skip ? chunk.subarray(skip) : chunk);
          skip = 0;
          return;
        }
        if (run.done) {
          leave();
          return controller.close();
        }
        await new Promise<void>((resolve) => (wake = resolve));
      }
    },
    // The browser went away; the reply keeps going.
    cancel() {
      leave();
    },
  });
}

/** Stops reply `id` (the stop button). True when there was one to stop. */
export function stopReply(id: string, owner: string | null): boolean {
  const run = runs.get(id);
  if (!run || (run.owner && run.owner !== owner)) return false;
  run.stop.abort();
  return true;
}

/** Whether reply `id` is still being written (for tests and the status endpoint). */
export const replyRunning = (id: string) => runs.get(id)?.done === false;

// ---------------------------------------------------------------------------------------------
// Steering (docs/product/web.md#message-queue): while a reply searches or researches on the server, messages the
// user sends meanwhile are put in its inbox, and the search takes them between steps (lib/server/web-search.ts).
// The inbox closes when the model starts writing: from then on a message waits for the reply to end, as before.

/** Most messages one reply takes mid-search, and the longest each may be. */
export const MAX_STEERS = 5;
export const MAX_STEER_CHARS = 8000;

interface Inbox {
  owner: string | null;
  texts: string[];
  /** All messages ever put in, to hold MAX_STEERS. */
  count: number;
}

const inboxes = new Map<string, Inbox>();

/** What a running search reads its steering messages from. */
export interface Steering {
  /** The messages that came since the last take. */
  take(): string[];
  /** Closes the inbox (the model starts writing) and returns what came since the last take. */
  close(): string[];
}

/** Opens reply `id`'s inbox for steering messages (only while it searches). */
export function openSteering(id: string, owner: string | null): Steering {
  const box: Inbox = { owner, texts: [], count: 0 };
  inboxes.set(id, box);
  const take = () => box.texts.splice(0);
  return {
    take,
    close: () => {
      if (inboxes.get(id) === box) inboxes.delete(id);
      return take();
    },
  };
}

/**
 * Puts a message into reply `id`'s running search. False when there is no search to join (it moved on to
 * writing, ended, belongs to someone else) or it has taken MAX_STEERS already: the message then waits.
 */
export function steerReply(id: string, owner: string | null, text: string): boolean {
  const box = inboxes.get(id);
  if (!box || (box.owner && box.owner !== owner) || box.count >= MAX_STEERS) return false;
  box.texts.push(text.slice(0, MAX_STEER_CHARS));
  box.count++;
  return true;
}

/** Forget every reply (tests). */
export const resetReplies = () => {
  runs.clear();
  inboxes.clear();
};
