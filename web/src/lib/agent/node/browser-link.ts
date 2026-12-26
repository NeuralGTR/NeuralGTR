/**
 * The app's end of the link to the NeuralGTR browser extension (docs/product/browser-extension.md#connecting-the-desktop-app-and-ngtr), in the
 * agent host's Node process (the desktop app's background process, or ngtr's own). It listens on a loopback
 * WebSocket; the extension connects, both sides prove they share a secret (lib/browser/link.ts), and then NeuralGTR
 * Code's and the desktop chats' user_browser_* calls go to it.
 *
 * Fails closed: loopback only, a chrome-extension:// Origin only (a web page can't connect), nothing but the handshake
 * before the proof, one pairing code at a time that expires in 5 minutes and dies after 5 wrong tries, an account key
 * only while the app is signed in, and tokens kept in a file only this user can read.
 */

import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import path from "node:path";
import type { Duplex } from "node:stream";

import { type BrowserCallResult, type BrowserLinkStatus, codeKey, LINK_PATH, linkMac, type LinkHello, type LinkProof, newPairCode, randomNonce, sameMac } from "@/lib/browser/link";
import { translator } from "@/lib/i18n/core";
import { BROWSER_PROTOCOL, type BrowserClient, type BrowserToolName, type FromExtension, type ToExtension } from "@/lib/browser/tools";

export interface BrowserLink {
  /** `client`: who asks, shown in the extension's approval window (default the app's own: Code, or ngtr). */
  call(tool: BrowserToolName, args: Record<string, unknown>, signal?: AbortSignal, ask?: { label?: string; client?: BrowserClient }): Promise<BrowserCallResult>;
  status(): BrowserLinkStatus;
  pair(): BrowserLinkStatus;
  cancelPair(): void;
  /**
   * The account's browser-link key while the app is signed in (app/api/browser-link), or null: a browser whose
   * extension is signed in to the same account then pairs with no code.
   */
  setAccountKey(key: string | null): void;
  /** Called with the new status when it changes (a browser connects or goes, a pairing starts or ends). */
  onChange(fn: (s: BrowserLinkStatus) => void): () => void;
  close(): Promise<void>;
}

interface SavedLink {
  id: string;
  token: string;
  at: number;
}

const PAIR_MS = 5 * 60_000;
const PAIR_TRIES = 5;
const HANDSHAKE_MS = 10_000;
/** A call can wait for the user's OK in the extension (2 minutes) and then for the page (30 s). */
const CALL_MS = 180_000;
const MAX_FRAME = 24 * 1024 * 1024;
const RECONNECT_MS = 35_000;

/** What a model is told when no browser is connected (in place of the call's result). */
export const notConnected = (app: string) => {
  const code = `get a code from ${app === "ngtr" ? "ngtr's /browser command" : "Settings → Code → Browser extension"} and enter it in the extension's settings (its toolbar button opens the side panel; then More → Settings, under Connected)`;
  const how = app === "ngtr" ? code : `sign the extension in to the same NeuralGTR account as this app (it connects by itself within 30 seconds), or ${code}`;
  return `The NeuralGTR browser extension isn't connected to ${app}. Tell the user how: install the NeuralGTR extension in Chrome or Edge, then ${how}. Then try again.`;
};

export function browserLink(o: { dir: string; ports: readonly number[]; name: string; client: BrowserClient }): BrowserLink {
  const file = path.join(o.dir, "browser-links.json");
  let links: SavedLink[] | null = null;
  const loadLinks = async () => {
    if (links) return links;
    try {
      const raw = JSON.parse(await readFile(file, "utf8")) as unknown;
      links = Array.isArray(raw) ? raw.filter((l): l is SavedLink => !!l && typeof l.id === "string" && typeof l.token === "string") : [];
    } catch {
      links = [];
    }
    return links;
  };
  const saveLinks = async (list: SavedLink[]) => {
    links = list;
    await mkdir(o.dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(list), { mode: 0o600 });
    await rename(tmp, file);
  };

  let port: number | null = null;
  let error: string | undefined;
  let pairing: { code: string; expires: number; tries: number } | null = null;
  let accountKey: string | null = null;
  const peers = new Set<Peer>();
  const listeners = new Set<(s: BrowserLinkStatus) => void>();
  let server: Server | null = null;

  const status = (): BrowserLinkStatus => {
    if (pairing && pairing.expires < Date.now()) pairing = null;
    return {
      port,
      ...(error ? { error } : {}),
      ...(pairing ? { pairing: { code: pairing.code, expires: pairing.expires } } : {}),
      connected: [...peers].filter((p) => p.welcome).map((p) => p.welcome!),
      paired: links?.length ?? 0,
      ...(accountKey ? { account: true } : {}),
    };
  };
  const changed = () => {
    const s = status();
    for (const fn of listeners) fn(s);
  };

  class Peer {
    welcome: { browser: string; version: string } | null = null;
    private stage: "hi" | "proof" | "open" = "hi";
    private extNonce = "";
    private appNonce = randomNonce();
    private secret = "";
    private linkId = "";
    /** How this browser proves itself: a saved link's token, the pairing code, or the account's key. */
    private via: "link" | "code" | "account" = "link";
    private buf = Buffer.alloc(0);
    private parts: Buffer[] = [];
    readonly calls = new Map<string, (r: BrowserCallResult) => void>();
    private timer = setTimeout(() => this.end(), HANDSHAKE_MS).unref();
    private sock: Duplex;
    constructor(sock: Duplex) {
      this.sock = sock;
      // The link never keeps the process running by itself (ngtr -p ends when its turn does).
      (sock as Duplex & { unref?: () => void }).unref?.();
      sock.on("data", (d: Buffer) => this.data(d));
      sock.on("close", () => this.gone());
      sock.on("error", () => this.gone());
    }

    send(m: unknown) {
      const body = Buffer.from(JSON.stringify(m));
      const n = body.length;
      const head = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x81, 127, 0, 0, 0, 0]), Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])]);
      this.sock.write(Buffer.concat([head, body]));
    }

    end() {
      clearTimeout(this.timer);
      this.sock.destroy();
    }

    private gone() {
      clearTimeout(this.timer);
      if (!peers.delete(this)) return;
      for (const r of this.calls.values()) r({ ok: false, output: "The browser extension disconnected before it answered (the browser closed, or the extension was paused or reloaded)." });
      this.calls.clear();
      changed();
    }

    /** WebSocket frames from the extension (always masked, per the protocol): text and close only. */
    private data(d: Buffer) {
      this.buf = Buffer.concat([this.buf, d]);
      for (;;) {
        if (this.buf.length < 2) return;
        const fin = (this.buf[0] & 0x80) !== 0;
        const op = this.buf[0] & 0x0f;
        const masked = (this.buf[1] & 0x80) !== 0;
        let len = this.buf[1] & 0x7f;
        let at = 2;
        if (len === 126) {
          if (this.buf.length < 4) return;
          len = this.buf.readUInt16BE(2);
          at = 4;
        } else if (len === 127) {
          if (this.buf.length < 10) return;
          len = Number(this.buf.readBigUInt64BE(2));
          at = 10;
        }
        if (!masked || len > MAX_FRAME) return this.end();
        if (this.buf.length < at + 4 + len) return;
        const mask = this.buf.subarray(at, at + 4);
        const payload = Buffer.from(this.buf.subarray(at + 4, at + 4 + len));
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
        this.buf = this.buf.subarray(at + 4 + len);
        if (op === 0x8) return this.end();
        if (op === 0x9) {
          this.sock.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload]));
          continue;
        }
        if (op !== 0x1 && op !== 0x0) continue;
        this.parts.push(payload);
        if (Buffer.concat(this.parts).length > MAX_FRAME) return this.end();
        if (!fin) continue;
        const text = Buffer.concat(this.parts).toString("utf8");
        this.parts = [];
        let m: unknown;
        try {
          m = JSON.parse(text);
        } catch {
          return this.end();
        }
        void this.message(m as { type?: string });
      }
    }

    private async message(m: { type?: string }) {
      if (this.stage === "hi") {
        const h = m as LinkHello;
        if (h.type !== "hi" || typeof h.nonce !== "string" || h.nonce.length < 16 || h.nonce.length > 64) return this.end();
        this.extNonce = h.nonce;
        if (h.pair) {
          if (!pairing || pairing.expires < Date.now()) {
            this.send({ type: "no", reason: "This app is not waiting to pair." });
            return this.end();
          }
          this.via = "code";
          this.secret = codeKey(pairing.code);
        } else {
          const ids = Array.isArray(h.ids) ? h.ids.filter((x): x is string => typeof x === "string").slice(0, 50) : [];
          const l = (await loadLinks()).find((x) => ids.includes(x.id));
          if (l) {
            this.secret = l.token;
            this.linkId = l.id;
          } else if (h.account === true && accountKey) {
            // Not paired yet, but both say they're signed in: the account's key proves it's the same account.
            this.via = "account";
            this.secret = accountKey;
          } else {
            this.send({ type: "no", reason: "This app doesn't know this browser: sign both in to the same NeuralGTR account, or connect it with a new code." });
            return this.end();
          }
        }
        this.stage = "proof";
        this.send({
          type: "proof",
          id: this.linkId || undefined,
          nonce: this.appNonce,
          mac: await linkMac(this.secret, "app", this.extNonce, this.appNonce),
          ...(this.via === "account" ? { account: true } : {}),
        } satisfies LinkProof);
        return;
      }
      if (this.stage === "proof") {
        const p = m as LinkProof;
        const good = p.type === "proof" && typeof p.mac === "string" && sameMac(p.mac, await linkMac(this.secret, "ext", this.extNonce, this.appNonce));
        if (!good) {
          if (this.via === "code" && pairing) {
            pairing.tries++;
            if (pairing.tries >= PAIR_TRIES) pairing = null;
            changed();
          }
          this.send({ type: "no", reason: this.via === "account" ? "This browser is signed in to a different NeuralGTR account." : "That code doesn't match: check it and try again." });
          return this.end();
        }
        clearTimeout(this.timer);
        this.stage = "open";
        if (this.via !== "link") {
          // The code is spent (or the account vouched once): a new, long secret is this browser's from now on.
          const id = randomBytes(9).toString("base64url");
          const token = randomBytes(32).toString("base64url");
          await saveLinks([...(await loadLinks()), { id, token, at: Date.now() }]);
          if (this.via === "code") pairing = null;
          this.send({ type: "paired", id, token, name: o.name });
        } else this.send({ type: "ready", id: this.linkId, name: o.name });
        peers.add(this);
        this.send({ type: "hello", protocol: BROWSER_PROTOCOL, client: o.client } satisfies ToExtension);
        changed();
        return;
      }
      const r = m as FromExtension | { type: "ping" };
      if (r.type === "welcome" && typeof r.version === "string") {
        if (r.protocol !== BROWSER_PROTOCOL) return this.end();
        this.welcome = { browser: String(r.browser || "Browser").slice(0, 40), version: r.version.slice(0, 20) };
        changed();
      } else if (r.type === "result" && typeof r.id === "string") {
        const done = this.calls.get(r.id);
        if (!done) return;
        this.calls.delete(r.id);
        done({ ok: !!r.ok, output: String(r.output ?? ""), ...(typeof r.image === "string" && r.image.startsWith("data:image/") ? { image: r.image } : {}) });
      }
    }
  }

  const upgrade = (req: IncomingMessage, sock: Duplex) => {
    const origin = String(req.headers.origin ?? "");
    const key = req.headers["sec-websocket-key"];
    const refuse = (code: number) => {
      sock.end(`HTTP/1.1 ${code} No\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    // Only a browser extension can send this Origin: web pages can't open the link.
    if (req.url !== LINK_PATH || !/^chrome-extension:\/\/[a-p]{32}$/.test(origin) || typeof key !== "string") return refuse(403);
    if (peers.size >= 8) return refuse(503);
    const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    new Peer(sock);
  };

  // Listen on the first free port of this app's range.
  const ready = (async () => {
    await loadLinks();
    for (const p of o.ports) {
      const s = createServer((_req, res) => {
        res.writeHead(404).end();
      });
      s.on("upgrade", upgrade);
      const ok = await new Promise<boolean>((resolve) => {
        s.once("error", () => resolve(false));
        s.listen(p, "127.0.0.1", () => resolve(true));
      });
      if (ok) {
        s.unref();
        server = s;
        port = p;
        error = undefined;
        changed();
        return;
      }
    }
    error = translator("settings")("browserExtension.portsInUse", { count: o.ports.length, ports: [...new Set([o.ports[0], o.ports.at(-1)])].join("–") });
    changed();
  })();

  let seq = 0;
  return {
    async call(tool, args, signal, ask) {
      await ready;
      // A paired browser reconnects within the extension's next look for apps (every 30 s), and one signed in to the
      // same account pairs then: wait for it that long.
      const live = () => [...peers].reverse().find((p) => p.welcome);
      if (!live() && ((await loadLinks()).length || accountKey)) {
        const end = Date.now() + RECONNECT_MS;
        while (!live() && Date.now() < end && !signal?.aborted) await new Promise((r) => setTimeout(r, 250));
      }
      const peer = live();
      if (!peer) return { ok: false, output: notConnected(o.name) };
      const id = `c${++seq}`;
      return new Promise<BrowserCallResult>((resolve) => {
        const timer = setTimeout(() => finish({ ok: false, output: "The browser didn't answer in time (3 minutes)." }), CALL_MS);
        const onAbort = () => {
          peer.send({ type: "cancel", id } satisfies ToExtension);
          finish({ ok: false, output: "Stopped." });
        };
        const finish = (r: BrowserCallResult) => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          peer.calls.delete(id);
          resolve(r);
        };
        if (signal?.aborted) return finish({ ok: false, output: "Stopped." });
        signal?.addEventListener("abort", onAbort, { once: true });
        peer.calls.set(id, finish);
        peer.send({ type: "call", id, tool, args, client: ask?.client ?? o.client, ...(ask?.label ? { label: ask.label } : {}) } satisfies ToExtension);
      });
    },
    status,
    pair() {
      pairing = { code: newPairCode(), expires: Date.now() + PAIR_MS, tries: 0 };
      changed();
      return status();
    },
    cancelPair() {
      pairing = null;
      changed();
    },
    setAccountKey(key) {
      if (key === accountKey) return;
      accountKey = key;
      changed();
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async close() {
      await ready;
      for (const p of peers) p.end();
      await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    },
  };
}
