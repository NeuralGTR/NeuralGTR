/**
 * Secrets the user gives the agent's commands (`request_secret`, docs/product/code.md#secrets): a token or password
 * typed into the app's own masked box, never into the chat. The value stays in this process's memory, for one session,
 * until the session is deleted or the app quits. It reaches only that session's commands, as an environment variable;
 * the model is told the name, and the value is taken out of everything that goes back to it (`redact`).
 *
 * That keeps a value from being shown by accident (a command that prints it, a file it was written to). A command that
 * encodes it some other way, or sends it somewhere, still can: the box says who gets to use it.
 */

import { ToolError } from "./rules.js";

/** Shorter values can't be hidden: taking "1234" out of every output would garble it and still give it away. */
export const MIN_SECRET_CHARS = 6;
export const MAX_SECRET_CHARS = 20_000;
/** Secrets one session holds. */
const MAX_SECRETS = 20;

/** Variables that change which program runs or what it loads: a secret never sets one of these. */
const REFUSED_NAMES =
  /^(PATH|PATHEXT|HOME|USER|LOGNAME|SHELL|PWD|OLDPWD|IFS|ENV|TERM|LANG|TMPDIR|TEMP|TMP|CI|NO_COLOR|USERPROFILE|USERNAME|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|COMSPEC|SYSTEMROOT|SYSTEMDRIVE|WINDIR|OS|PROMPT_COMMAND|PS\d|EDITOR|VISUAL|PAGER|[A-Z_]*PROXY|HOMEBREW_.*|LC_.*|LD_.*|DYLD_.*|BASH_.*|GIT_.*|SSH_.*|NODE_OPTIONS|NODE_PATH|NODE_EXTRA_CA_CERTS|NPM_CONFIG_(?!.*TOKEN).*|PYTHON.*|PERL5?.*|RUBY(OPT|LIB)|GEM_(HOME|PATH)|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS|CLASSPATH|RUSTC.*|RUSTFLAGS|CARGO_(HOME|BUILD_.*|TARGET_.*)|GO(FLAGS|PATH|ROOT|PROXY)|NEURALGTR_.*)$/;

/** The variable a secret is asked under; throws, for the model, when it can't be one. */
export function secretName(v: unknown): string {
  const name = String(v ?? "").trim();
  if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(name)) throw new ToolError("name must be an environment variable name in capitals, such as STRIPE_TEST_KEY.");
  if (REFUSED_NAMES.test(name)) throw new ToolError(`${name} changes how programs run, so it can't hold a secret. Use the name of the key itself, such as STRIPE_TEST_KEY.`);
  return name;
}

export const placeholder = (name: string) => `[secret ${name}]`;

/** How a value shows in output: as it is, and in the encodings programs commonly print it in. Longest first. */
function forms(value: string): string[] {
  const b64 = Buffer.from(value).toString("base64");
  const hex = Buffer.from(value).toString("hex");
  const all = [value, JSON.stringify(value).slice(1, -1), encodeURIComponent(value), b64, b64.replace(/=+$/, ""), b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""), hex, hex.toUpperCase()];
  return [...new Set(all)].sort((a, b) => b.length - a.length);
}

/** `text` with every secret's value replaced by its placeholder. */
export function redact(text: string, secrets: Readonly<Record<string, string>> | undefined): string {
  let out = text;
  for (const [form, name] of Object.entries(secrets ?? {})
    .flatMap(([name, value]) => forms(value).map((f): [string, string] => [f, name]))
    // A value inside another one (a user name inside a URL) goes after it, so the longer is taken out whole.
    .sort((a, b) => b[0].length - a[0].length))
    out = out.replaceAll(form, placeholder(name));
  return out;
}

/** How many characters at the end of `text` may be the start of a value still being printed: held back until it's whole. */
export function unfinished(text: string, secrets: Readonly<Record<string, string>> | undefined): number {
  let most = 0;
  for (const value of Object.values(secrets ?? {}))
    for (const form of forms(value))
      for (let n = Math.min(form.length - 1, text.length); n > most; n--)
        if (text.endsWith(form.slice(0, n))) {
          most = n;
          break;
        }
  return most;
}

/** A tool's result (or any JSON value) with the values taken out of every string in it. */
function redactDeep<T>(v: T, secrets: Record<string, string>): T {
  if (typeof v === "string") return redact(v, secrets) as T;
  if (Array.isArray(v)) return v.map((x) => redactDeep(x, secrets)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactDeep(x, secrets)])) as T;
  return v;
}

export class Secrets {
  /** Typed in the box for one call that is waiting for the user's answer. */
  readonly #typed = new Map<string, { session: string; name: string; value: string }>();
  readonly #held = new Map<string, Map<string, string>>();

  /** The user typed a value for the call `callId`. It counts once the call runs (`take`). From the window or terminal only. */
  offer(session: string, callId: string, name: unknown, value: unknown): void {
    if (!session || !callId) throw new ToolError("Not allowed.");
    const v = typeof value === "string" ? value.trim() : "";
    if (v.length < MIN_SECRET_CHARS) throw new ToolError(`A secret needs at least ${MIN_SECRET_CHARS} characters: a shorter one can't be kept out of what the agent sees.`);
    if (v.length > MAX_SECRET_CHARS) throw new ToolError("That is too long for a secret.");
    // One box per session is answered at a time; an answer that was never taken isn't kept.
    for (const [k, t] of this.#typed) if (t.session === session) this.#typed.delete(k);
    this.#typed.set(`${session}\0${callId}`, { session, name: secretName(name), value: v });
  }

  /** The call the user answered: its value becomes the session's. False when nothing was typed for exactly this call. */
  take(session: string, callId: string, name: unknown): boolean {
    const key = `${session}\0${callId}`;
    const typed = this.#typed.get(key);
    this.#typed.delete(key);
    if (!typed || typed.name !== secretName(name)) return false;
    const mine = this.#held.get(session) ?? new Map<string, string>();
    if (!mine.has(typed.name) && mine.size >= MAX_SECRETS) throw new ToolError(`This session already holds ${MAX_SECRETS} secrets.`);
    mine.set(typed.name, typed.value);
    this.#held.set(session, mine);
    return true;
  }

  /** The variables for this session's commands; undefined when it has none. */
  env(session: unknown): Record<string, string> | undefined {
    const mine = typeof session === "string" ? this.#held.get(session) : undefined;
    return mine && Object.fromEntries(mine);
  }

  forget(session: string): void {
    this.#held.delete(session);
    for (const [k, t] of this.#typed) if (t.session === session) this.#typed.delete(k);
  }

  /** Takes every session's values out of what goes to the agent host: a file or log one session wrote, another may read. */
  clean<T>(v: T): T {
    if (!this.#held.size) return v;
    let out = v;
    for (const mine of this.#held.values()) out = redactDeep(out, Object.fromEntries(mine));
    return out;
  }
}
