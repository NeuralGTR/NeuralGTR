/**
 * Who may use `ngtr serve` (docs/product/remote.md#a-server-ngtr-serve): one key, made on the first run and kept in
 * ngtr's own folder, for programs; and browsers, each let in once with a short one-time code. A browser trades the code
 * for a token of its own, so the key never reaches a page and one browser can be put out without the others.
 *
 * Fails closed: a code works once, for a few minutes, and dies after a few wrong tries; a browser's token is kept here
 * only as its hash; secrets are compared in constant time. An unreadable file lets nobody in.
 */

import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export const CODE_TTL_MS = 5 * 60_000;
export const CODE_TRIES = 5;
export const MAX_BROWSERS = 10;
/** A browser that hasn't been here for this long pairs again. */
export const BROWSER_IDLE_MS = 30 * 24 * 60 * 60_000;
/** When a browser was last here is written at most this often. */
const SEEN_EVERY_MS = 60 * 60_000;
/** No 0/O, 1/I/L or U: read off a terminal and typed into another computer. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LENGTH = 8;

export interface ServeBrowser {
  id: string;
  name: string;
  createdAt: number;
  seenAt: number;
}
interface Kept extends ServeBrowser {
  hash: string;
}
interface File {
  key: string;
  browsers: Kept[];
  /** The code that works now, as its hash. */
  code: { hash: string; expiresAt: number; tries: number } | null;
}

/** Who a request comes from: a program with the key, or a paired browser. */
export type Caller = { kind: "key" } | { kind: "browser"; id: string };

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
/** Compared as hashes, so neither the length nor the first wrong character shows in the time it takes. */
const same = (a: string, b: string) => timingSafeEqual(Buffer.from(sha256(a), "hex"), Buffer.from(sha256(b), "hex"));
const secret = () => randomBytes(32).toString("base64url");
/** A code as typed: any case, with or without the dash. */
const plain = (code: string) => code.toUpperCase().replace(/[^0-9A-Z]/g, "");

/** A browser's own words, shown in the terminal: no control or invisible format characters. */
export const cleanName = (raw: unknown) =>
  (typeof raw === "string" ? raw : "")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim()
    .slice(0, 60) || "Browser";

export interface ServeAccess {
  key(): string;
  /** Makes the one code that works now; an earlier one stops working. */
  newCode(): { code: string; expiresAt: number };
  /** Whether this code still lets someone in. */
  waiting(code: string): boolean;
  /** Trades a code for a browser's token, or null: wrong, used, expired, or tried too often (never says which). */
  redeem(code: unknown, name: unknown): { token: string; browser: ServeBrowser } | null;
  /** Who holds this token, or null. Read from the file each time, so a browser removed elsewhere is out at once. */
  check(token: unknown): Caller | null;
  browsers(): ServeBrowser[];
  /** Puts a browser out, by its id. */
  remove(id: string): boolean;
  /** A new key; every browser pairs again. */
  reset(): void;
}

export const accessFile = (dir: string) => path.join(dir, "serve.json");

/**
 * Everything is in one file only this user can read, `serve.json`, and read again for each question: `ngtr serve code`
 * in another terminal works on a running server through it, with nothing sent over a port.
 */
export function serveAccess(dir: string): ServeAccess {
  const file = accessFile(dir);
  const write = (f: File): File => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(f, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, file);
    return f;
  };
  const read = (): File => {
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return write({ key: secret(), browsers: [], code: null });
      throw e;
    }
    const f = JSON.parse(raw) as Partial<File> | null;
    if (!f || typeof f.key !== "string" || f.key.length < 32 || !Array.isArray(f.browsers)) throw new Error(`${file} is damaged: ngtr serve --new-key starts over.`);
    const c = f.code;
    return {
      key: f.key,
      browsers: f.browsers.filter((b) => b && typeof b.id === "string" && typeof b.hash === "string" && typeof b.seenAt === "number"),
      code: c && typeof c.hash === "string" && typeof c.expiresAt === "number" && typeof c.tries === "number" ? c : null,
    };
  };
  const alive = (f: File) => f.browsers.filter((b) => Date.now() - b.seenAt < BROWSER_IDLE_MS);
  const shown = ({ id, name, createdAt, seenAt }: Kept): ServeBrowser => ({ id, name, createdAt, seenAt });

  return {
    key: () => read().key,
    newCode() {
      const f = read();
      const c = Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
      const expiresAt = Date.now() + CODE_TTL_MS;
      write({ ...f, code: { hash: sha256(c), expiresAt, tries: 0 } });
      return { code: `${c.slice(0, 4)}-${c.slice(4)}`, expiresAt };
    },
    waiting(code) {
      const c = read().code;
      return c !== null && Date.now() < c.expiresAt && same(sha256(plain(code)), c.hash);
    },
    redeem(typed, name) {
      const f = read();
      const code = f.code;
      if (!code || Date.now() >= code.expiresAt) return null;
      if (typeof typed !== "string" || typed.length > 40 || !same(sha256(plain(typed)), code.hash)) {
        const tries = code.tries + 1;
        write({ ...f, code: tries >= CODE_TRIES ? null : { ...code, tries } });
        return null;
      }
      const token = secret();
      const now = Date.now();
      const b: Kept = { id: randomUUID(), name: cleanName(name), createdAt: now, seenAt: now, hash: sha256(token) };
      // Full: the browser that was away the longest makes room.
      const others = alive(f)
        .sort((x, y) => y.seenAt - x.seenAt)
        .slice(0, MAX_BROWSERS - 1);
      write({ ...f, browsers: [...others, b], code: null });
      return { token, browser: shown(b) };
    },
    check(token) {
      if (typeof token !== "string" || !token || token.length > 200) return null;
      const f = read();
      if (same(token, f.key)) return { kind: "key" };
      const hash = sha256(token);
      const b = alive(f).find((x) => same(x.hash, hash));
      if (!b) return null;
      if (Date.now() - b.seenAt > SEEN_EVERY_MS) write({ ...f, browsers: f.browsers.map((x) => (x === b ? { ...b, seenAt: Date.now() } : x)) });
      return { kind: "browser", id: b.id };
    },
    browsers: () => alive(read()).map(shown),
    remove(id) {
      const f = read();
      const browsers = f.browsers.filter((b) => b.id !== id);
      if (browsers.length === f.browsers.length) return false;
      write({ ...f, browsers });
      return true;
    },
    reset: () => void write({ key: secret(), browsers: [], code: null }),
  };
}
