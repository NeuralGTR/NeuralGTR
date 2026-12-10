/**
 * The driver of one computer's link (anywhere-machine.ts): the encrypted channel through the relay, and requests over
 * it answered as ordinary `Response`s, so the chat client reads a reply from the user's own computer exactly as it
 * reads one from our server. A broken connection rejects like a failed `fetch` (a TypeError), which the chat client
 * already recovers from by reading the reply on from where it stopped.
 */

import { createChannel, type Channel } from "./channel";
import { idleLink, transition, type LinkEvent, type LinkState } from "./anywhere-machine";
import { parseAnswers, type Answer, type Ask, type Method } from "./anywhere-protocol";
import { connectRelay, RelayPostError, type RelayLink } from "./relay-client";

/** How long a request waits for the computer before the person is told it is away. */
const CONNECT_MS = 12_000;
/** How long the computer may take to say a request arrived. */
const GOT_MS = 15_000;
/** An unused link is closed after this long; the next message opens it again. */
const IDLE_MS = 45_000;
/** Hello is said again this often until the computer answers. */
const HELLO_MS = 3_000;
/** How long another tab of this browser may keep the link before this one takes it. */
const TAB_MS = 2_000;

/** The computer didn't answer: it is off or asleep, NeuralGTR is closed, or Local Anywhere is off there. */
export class ComputerAway extends Error {}

const lost = () => new TypeError("The connection to your computer was lost.");

interface Pending {
  got: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  next: number;
  body: ReadableStreamDefaultController<Uint8Array> | null;
  resolve: (r: Response) => void;
  reject: (e: unknown) => void;
  done: () => void;
}

export interface AnywhereLink {
  request(method: Method, path: string, body?: unknown, signal?: AbortSignal): Promise<Response>;
  state(): LinkState["status"];
  close(): void;
}

export function anywhereLink(o: { origin: string; room: string; key: CryptoKey; onState?: (s: LinkState["status"]) => void }): AnywhereLink {
  let state: LinkState = idleLink;
  let last = 0;
  let nextId = 0;
  let channel: Channel | null = null;
  let shut: (() => void) | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  const waiting = new Set<{ go: () => void; refuse: () => void }>();
  const pending = new Map<number, Pending>();
  const encoder = new TextEncoder();

  const dispatch = (ev: LinkEvent) => {
    const r = transition(state, ev, last);
    if (r.state === state) return;
    const changed = r.state.status !== state.status;
    state = r.state;
    if (state.status !== "idle") last = state.attempt;
    if (changed) o.onState?.(state.status);
    for (const e of r.effects) {
      if (e.type === "open") shut = open(e.attempt);
      if (e.type === "wait") {
        const attempt = e.attempt;
        clearTimeout(waitTimer);
        waitTimer = setTimeout(() => dispatch({ type: "timeout", attempt }), CONNECT_MS);
      }
      if (e.type === "close") {
        shut?.();
        shut = null;
        channel = null;
      }
      if (e.type === "ready") for (const w of [...waiting]) w.go();
      if (e.type === "refuse") for (const w of [...waiting]) w.refuse();
      if (e.type === "cut") for (const p of [...pending.values()]) fail(p, lost());
    }
    rest();
  };

  /** Starts (or stops) counting down to closing an unused link. */
  const rest = () => {
    clearTimeout(idleTimer);
    if (state.status === "live" && !pending.size && !waiting.size) idleTimer = setTimeout(() => dispatch({ type: "release" }), IDLE_MS);
  };

  const fail = (p: Pending, e: unknown) => {
    p.done();
    if (p.body) p.body.error(e);
    else p.reject(e);
  };

  function open(attempt: number): () => void {
    let stopped = false;
    let relay: RelayLink | null = null;
    let hello: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      if (stopped) return;
      const ch = createChannel({
        room: o.room,
        key: o.key,
        role: "phone",
        post: (f) => relay!.post(f),
        onMessage: (text) => parseAnswers(text).forEach(take),
        onPeer: () => dispatch({ type: "answered", attempt }),
      });
      channel = ch;
      const greet = () => void ch.open().then(() => ch.peered() && dispatch({ type: "answered", attempt }), () => undefined);
      relay = connectRelay({
        origin: o.origin,
        room: o.room,
        as: "phone",
        onFrame: (f) => void ch.receive(f),
        onOnline: greet,
        onState: (s) => (s === "offline" || s === "off") && dispatch({ type: "dropped", attempt }),
      });
      hello = setInterval(() => state.status === "connecting" && greet(), HELLO_MS);
    };
    // One tab of this browser on the link at a time: the relay passes a room's frames to one listener on each side.
    const release = holdTab(`neuralgtr-anywhere-${o.room}`, start, () => !stopped && dispatch({ type: "release" }));
    return () => {
      stopped = true;
      clearInterval(hello);
      relay?.close();
      release();
    };
  }

  function take(a: Answer): void {
    const p = pending.get(a.id);
    if (!p) return;
    p.got = true;
    clearTimeout(p.timer);
    if (a.t === "head") {
      if (p.body) return;
      const stream = new ReadableStream<Uint8Array>({ start: (c) => void (p.body = c), cancel: () => stop(a.id) });
      const status = a.status >= 200 && a.status <= 599 && a.status !== 204 && a.status !== 205 && a.status !== 304 ? a.status : 502;
      p.resolve(new Response(stream, { status, headers: { "Content-Type": a.type, ...(a.retryAfter ? { "Retry-After": a.retryAfter } : {}) } }));
    } else if (a.t === "data") {
      // A piece is missing: read the reply again from the last whole event instead of showing a gap.
      if (a.s !== p.next++ || !p.body) return fail(p, lost());
      p.body.enqueue(encoder.encode(a.text));
    } else if (a.t === "end") {
      if (a.s !== p.next || !p.body) return fail(p, lost());
      p.done();
      p.body.close();
    } else if (a.t === "lost") fail(p, lost());
  }

  const send = (a: Ask) => channel?.send(JSON.stringify(a)) ?? Promise.reject(lost());
  const stop = (id: number) => {
    pending.get(id)?.done();
    void send({ t: "cancel", id }).catch(() => undefined);
  };

  return { state: () => state.status, close: () => dispatch({ type: "release" }), request };

  async function request(method: Method, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    signal?.throwIfAborted();
    if (state.status !== "live")
      await new Promise<void>((resolve, reject) => {
        const end = () => {
          waiting.delete(w);
          signal?.removeEventListener("abort", abort);
        };
        const abort = () => (end(), reject(signal!.reason));
        const w = { go: () => (end(), resolve()), refuse: () => (end(), reject(new ComputerAway())) };
        waiting.add(w);
        signal?.addEventListener("abort", abort, { once: true });
        dispatch({ type: "need" });
      });
    const id = ++nextId;
    return new Promise<Response>((resolve, reject) => {
      const abort = () => {
        const p = pending.get(id);
        if (!p) return;
        fail(p, signal!.reason);
        void send({ t: "cancel", id }).catch(() => undefined);
      };
      const p: Pending = {
        got: false,
        timer: undefined,
        next: 0,
        body: null,
        resolve,
        reject,
        done: () => {
          clearTimeout(p.timer);
          pending.delete(id);
          signal?.removeEventListener("abort", abort);
          rest();
        },
      };
      pending.set(id, p);
      rest();
      signal?.addEventListener("abort", abort, { once: true });
      send({ t: "req", id, method, path, ...(body === undefined ? {} : { body }) }).then(
        () => {
          // Sent whole (a long chat takes a while to upload): now it should be heard soon.
          if (pending.get(id) === p && !p.got) p.timer = setTimeout(() => (fail(p, lost()), dispatch({ type: "release" })), GOT_MS);
        },
        (e: unknown) => {
          if (pending.get(id) !== p) return;
          if (!(e instanceof RelayPostError)) return fail(p, lost());
          // The relay's own words (a limit, too big) are for the person.
          if (e.status !== 409) return fail(p, new Error(e.message));
          // The computer isn't there any more, so it never got the request whole: look for it again, then ask again.
          p.done();
          if (state.status === "live") dispatch({ type: "dropped", attempt: state.attempt });
          request(method, path, body, signal).then(resolve, reject);
        },
      );
    });
  }
}

/**
 * Runs `start` once this tab holds `name` among this browser's tabs. A tab that has it and doesn't let go soon loses it
 * (`onTaken`): its replies run on at the computer and are read on when it gets the link back.
 */
function holdTab(name: string, start: () => void, onTaken: () => void): () => void {
  const locks = globalThis.navigator?.locks;
  if (!locks) {
    start();
    return () => undefined;
  }
  let free: () => void = () => undefined;
  let released = false;
  const held = () => {
    if (released) return Promise.resolve();
    start();
    return new Promise<void>((resolve) => (free = resolve));
  };
  const patience = new AbortController();
  const timer = setTimeout(() => patience.abort(), TAB_MS);
  locks
    .request(name, { signal: patience.signal }, () => (clearTimeout(timer), held()))
    .catch((e: unknown) => {
      if (released) return undefined;
      if (!patience.signal.aborted || !(e instanceof DOMException)) return onTaken();
      return locks.request(name, { steal: true }, held).catch(() => void (!released && onTaken()));
    });
  return () => {
    released = true;
    clearTimeout(timer);
    free();
  };
}
