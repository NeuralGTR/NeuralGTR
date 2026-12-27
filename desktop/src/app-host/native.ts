/**
 * What the host asks the native app (docs/product/desktop-core.md#what-the-host-asks): the system's dialogs, the
 * keychain, the clipboard and the like, which only the program with the windows can do. Each
 * question goes out as `{ t: "ask", id, what, arg }` and comes back as `{ t: "answer", id, ok, value | error }`.
 *
 * An answer is checked here, once. One that is missing or makes no sense is an error, and whoever asked takes that as
 * a no (electron.ts).
 */

export interface MessageQuestion {
  type: "none" | "info" | "warning" | "error" | "question";
  title: string;
  message: string;
  detail: string;
  buttons: string[];
  /** The button Enter presses. */
  default: number;
  /** The button Esc and closing the dialog press; null when there is none. */
  cancel: number | null;
  checkbox: { label: string; checked: boolean } | null;
}
export interface FileFilter {
  name: string;
  extensions: string[];
}
/** Each question's argument. */
export interface Questions {
  "dialog.message": MessageQuestion;
  "dialog.open": { title: string; message: string; button: string; folder: string; filters: FileFilter[]; folders: boolean; many: boolean };
  "dialog.save": { title: string; path: string; filters: FileFilter[] };
  /** A website's question for a name and a password, which only the user may answer. */
  "dialog.sign-in": { message: string; detail: string; name: string; password: string; give: string; cancel: string };
  /** Brings the app's window forward, on a Code session when one is named. */
  "window.show": { session: string | null };
  "app.quit": { restart: boolean };
  /** In the user's browser, or the system's settings. */
  "open.url": { url: string };
  "open.path": { path: string };
  "open.reveal": { path: string };
  "clipboard.read": Record<string, never>;
  /** Where the user is, from the system, which asks them too the first time. Only after they said yes to whoever wants it. */
  "place.find": Record<string, never>;
  "clipboard.write": { text: string };
  /** Answered when the notification is gone. */
  notify: { title: string; body: string; silent: boolean };
  beep: Record<string, never>;
  /** Keeps the computer (`system`), or its screen too (`screen`), awake until `awake.stop` with the same id. */
  "awake.start": { id: number; what: "system" | "screen" };
  "awake.stop": { id: number };
  "keychain.available": Record<string, never>;
  /** Encrypts with a key only the system's keychain has. The host writes down what comes back. */
  "keychain.seal": { text: string };
  "keychain.open": { sealed: string };
  /** The proxy the system would use for an address, as a PAC file says it ("PROXY host:port; DIRECT"). */
  "proxy.resolve": { url: string };
  /** A picture in any format the app reads, as a JPEG on white, its longer side at most `side`. */
  "picture.fit": { data: Uint8Array; side: number };
  /** A PDF's first pages as JPEGs, each with its longer side `side`. */
  "pdf.draw": { data: Uint8Array; pages: number; side: number };
}

type Fields = Record<string, unknown>;

const wrong = (): never => {
  throw new Error("The app gave an answer that makes no sense.");
};
const fields = (v: unknown): Fields => (v && typeof v === "object" && !Array.isArray(v) ? (v as Fields) : wrong());
const text = (v: unknown): string => (typeof v === "string" ? v : wrong());
const bool = (v: unknown): boolean => (typeof v === "boolean" ? v : wrong());
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : wrong());
const bytes = (v: unknown): Uint8Array => (v instanceof Uint8Array && v.length ? v : wrong());
const list = <T>(v: unknown, each: (x: unknown) => T): T[] => (Array.isArray(v) ? v.map(each) : wrong());
const nothing = (): null => null;

const ANSWERS = {
  "dialog.message": (v) => ({ button: v.button === null ? null : num(v.button), checked: bool(v.checked) }),
  "dialog.open": (v) => ({ paths: list(v.paths, text) }),
  "dialog.save": (v) => ({ path: v.path === null ? null : text(v.path) }),
  "dialog.sign-in": (v) => ({ given: v.given === null ? null : { name: text(fields(v.given).name), password: text(fields(v.given).password) } }),
  "window.show": nothing,
  "app.quit": nothing,
  "open.url": nothing,
  "open.path": nothing,
  "open.reveal": nothing,
  "clipboard.read": (v) => ({ text: text(v.text) }),
  "place.find": (v) => ({ place: v.place === null ? null : { latitude: num(fields(v.place).latitude), longitude: num(fields(v.place).longitude) } }),
  "clipboard.write": nothing,
  notify: (v) => ({ clicked: bool(v.clicked) }),
  beep: nothing,
  "awake.start": nothing,
  "awake.stop": nothing,
  "keychain.available": (v) => ({ available: bool(v.available) }),
  "keychain.seal": (v) => ({ sealed: text(v.sealed) }),
  "keychain.open": (v) => ({ text: text(v.text) }),
  "proxy.resolve": (v) => ({ proxy: text(v.proxy) }),
  "picture.fit": (v) => ({ jpeg: bytes(v.jpeg) }),
  "pdf.draw": (v) => ({ jpegs: list(v.jpegs, bytes) }),
} satisfies { [K in keyof Questions]: (v: Fields) => unknown };

export type Answer<K extends keyof Questions> = ReturnType<(typeof ANSWERS)[K]>;

export interface AskMessage {
  t: "ask";
  id: number;
  what: keyof Questions;
  arg: unknown;
}

let send: ((m: AskMessage) => void) | null = null;
let lastId = 0;
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

/** Where questions go: the one connection to the app. */
export function askThrough(fn: (m: AskMessage) => void): void {
  send = fn;
}

/** Asks the app. There is no time limit, since most answers are the user's; the host ends with the app. */
export async function ask<K extends keyof Questions>(what: K, arg: Questions[K]): Promise<Answer<K>> {
  const out = send;
  if (!out) throw new Error("The app isn't connected.");
  const value = await new Promise<unknown>((resolve, reject) => {
    const id = ++lastId;
    waiting.set(id, { resolve, reject });
    out({ t: "ask", id, what, arg });
  });
  return ANSWERS[what](ANSWERS[what] === nothing ? {} : fields(value)) as Answer<K>;
}

/** Asks without anyone waiting for the answer; a failure is only logged. */
export function tell<K extends keyof Questions>(what: K, arg: Questions[K]): void {
  ask(what, arg).catch((e: unknown) => console.warn(`${what}: ${e instanceof Error ? e.message : String(e)}`));
}

/** Takes an answer; true when the message was one. An answer to nothing, or a second one, does nothing. */
export function answered(message: unknown): boolean {
  const m = message as { t?: unknown; id?: unknown; ok?: unknown; value?: unknown; error?: unknown } | null;
  if (!m || typeof m !== "object" || m.t !== "answer") return false;
  const asked = typeof m.id === "number" ? waiting.get(m.id) : undefined;
  if (!asked) return true;
  waiting.delete(m.id as number);
  if (m.ok === true) asked.resolve(m.value);
  else asked.reject(new Error(typeof m.error === "string" && m.error ? m.error : "The app couldn't do that."));
  return true;
}
