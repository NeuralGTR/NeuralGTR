/**
 * What a new chat sends before the user's words (the app's instructions and its tools) is read by a local model as soon
 * as it is loaded, so the first message starts as quickly as the ones after it (docs/product/local-models.md#loading-and-unloading).
 * The lifecycle as a pure machine, and the page's one driver of it. Only what was read last is remembered: it goes when
 * the model is unloaded.
 */

export type ReadAhead =
  | { status: "idle" }
  /** Loaded, and about to read: not ready to be called ready. */
  | { status: "planned"; model: string }
  /** `text` is what is being read, `share` how much of it so far (null until the engine says). */
  | { status: "reading"; model: string; text: string; attempt: number; share: number | null }
  | { status: "read"; model: string; text: string };

export type ReadAheadEvent =
  | { type: "plan"; model: string }
  /** Nothing was started after all (a reply began first). */
  | { type: "unplan" }
  | { type: "start"; model: string; text: string; attempt: number }
  | { type: "progress"; attempt: number; share: number }
  | { type: "done"; attempt: number }
  | { type: "failed"; attempt: number }
  /** The model isn't loaded any more, or another one is used. */
  | { type: "forget" };

export const IDLE: ReadAhead = { status: "idle" };

export function transition(s: ReadAhead, e: ReadAheadEvent): ReadAhead {
  if (e.type === "forget") return IDLE;
  if (e.type === "plan") return s.status === "idle" ? { status: "planned", model: e.model } : s;
  if (e.type === "unplan") return s.status === "planned" ? IDLE : s;
  if (e.type === "start") {
    const same = (s.status === "reading" || s.status === "read") && s.model === e.model && s.text === e.text;
    return same ? s : { status: "reading", model: e.model, text: e.text, attempt: e.attempt, share: null };
  }
  if (s.status !== "reading" || s.attempt !== e.attempt) return s;
  if (e.type === "progress") return { ...s, share: e.share };
  return e.type === "done" ? { status: "read", model: s.model, text: s.text } : IDLE;
}

/** How far a model is with reading ahead, or null when it isn't: `share` is null until the engine says. */
export const readingOf = (s: ReadAhead, model: string): { share: number | null } | null => ((s.status === "reading" || s.status === "planned") && s.model === model ? { share: s.status === "reading" ? s.share : null } : null);

let state: ReadAhead = IDLE;
let attempts = 0;
let running: { controller: AbortController; ended: Promise<void> } | null = null;
const listeners = new Set<() => void>();

function dispatch(e: ReadAheadEvent): void {
  const next = transition(state, e);
  if (next === state) return;
  state = next;
  for (const l of listeners) l();
}

export const readAheadState = (): ReadAhead => state;

export function onReadAhead(l: () => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** Has the model read `text` (what tells one start of a chat from another) with `run`, unless it already has. */
export function readAhead(model: string, text: string, run: (onShare: (share: number) => void, signal: AbortSignal) => Promise<void>): void {
  const attempt = ++attempts;
  dispatch({ type: "start", model, text, attempt });
  if (state.status !== "reading" || state.attempt !== attempt) return;
  running?.controller.abort();
  const controller = new AbortController();
  const ended = run((share) => dispatch({ type: "progress", attempt, share }), controller.signal).then(
    () => dispatch({ type: "done", attempt }),
    // Nothing to tell the user: the message reads it itself, and says so.
    () => dispatch({ type: "failed", attempt }),
  );
  running = { controller, ended };
}

/** The model is loaded and will be asked to read in a moment; `unplanRead` when it wasn't after all. */
export const planRead = (model: string): void => dispatch({ type: "plan", model });
export const unplanRead = (): void => dispatch({ type: "unplan" });

export function forgetRead(): void {
  running?.controller.abort();
  running = null;
  dispatch({ type: "forget" });
}

/**
 * Before a message to `model`: waits for its reading ahead to end, since a second request beside it would read the same
 * text again. Reading for another model is stopped instead. Ends early when the message is stopped.
 */
export async function readAheadEnded(model: string, signal: AbortSignal, onShare: (share: number) => void): Promise<void> {
  if (state.status !== "reading" || !running) return;
  if (state.model !== model) return forgetRead();
  const say = () => {
    const share = readingOf(state, model)?.share;
    if (typeof share === "number") onShare(share);
  };
  say();
  const off = onReadAhead(say);
  let stopped = () => {};
  const stop = new Promise<void>((resolve) => (stopped = resolve));
  signal.addEventListener("abort", stopped, { once: true });
  if (signal.aborted) stopped();
  try {
    await Promise.race([running.ended, stop]);
  } finally {
    off();
    signal.removeEventListener("abort", stopped);
  }
}
