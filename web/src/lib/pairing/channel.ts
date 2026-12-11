/**
 * The end-to-end encrypted channel between NeuralGTR Desktop and a paired phone (docs/product/phone.md). Both sides
 * send frames through our relay (app/api/relay), which passes them along and can't read or forge them. Isomorphic:
 * WebCrypto only, so the same code runs in the phone's page and in the desktop app's agent host.
 *
 * Pairing: the computer shows a link (as a QR code) with a random room id and its public key in the URL's fragment,
 * which never reaches a server. The phone makes its own key pair and sends `join` with its public key and a `proof`:
 * a frame sealed with the key both sides derive (ECDH P-256 → HKDF-SHA-256 → AES-256-GCM). Only someone who scanned
 * the link has the computer's public key, so the relay can't put its own key in the phone's place.
 *
 * Frames: each side starts a connection with a fresh random nonce (`open`), and every later frame is sealed with
 * both sides' current nonces and a counter in its additional data. So a frame can't be replayed, reordered, sent
 * the other way or into another connection, and one from the relay is rejected.
 */

export type Role = "desktop" | "phone";

/** What a pairing is for: Code on the computer (docs/product/phone.md), or its local models (docs/product/local-anywhere.md). */
export type PairingUse = "code" | "models";

/** What a pairing link carries, after the `#`. */
export interface PairingOffer {
  room: string;
  /** The computer's public key (raw P-256 point, base64url). */
  desktopKey: string;
}

/** The largest frame the relay takes (app/api/relay); longer messages are sent in parts. */
export const MAX_FRAME = 512 * 1024;
/**
 * Characters per part: up to 3 bytes each in UTF-8, escaped, then base64 and the envelope, still within MAX_FRAME for
 * any text people write.
 */
const PART = 96 * 1024;
/** The longest message a channel puts back together. */
export const MAX_MESSAGE = 32 * 1024 * 1024;
const ROOM = /^[A-Za-z0-9_-]{22}$/;
const INFO = "neuralgtr-pair-v1";

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("This page needs a secure connection (HTTPS) to pair.");
  return s;
};

export const b64u = (bytes: Uint8Array): string => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export function fromB64u(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const random = (n: number) => b64u(globalThis.crypto.getRandomValues(new Uint8Array(n)));
export const isRoom = (s: unknown): s is string => typeof s === "string" && ROOM.test(s);

async function keyPair() {
  const pair = await subtle().generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const pub = b64u(new Uint8Array(await subtle().exportKey("raw", pair.publicKey)));
  return { pair, pub };
}

/** The shared key: from the ECDH secret, bound to the room and both public keys. */
async function derive(own: CryptoKey, peerPub: string, room: string, desktopPub: string, phonePub: string, extractable: boolean): Promise<CryptoKey> {
  const peer = await subtle().importKey("raw", fromB64u(peerPub), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const bits = await subtle().deriveBits({ name: "ECDH", public: peer }, own, 256);
  const hkdf = await subtle().importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  const info = new TextEncoder().encode(`${INFO}|${desktopPub}|${phonePub}`);
  return subtle().deriveKey({ name: "HKDF", hash: "SHA-256", salt: fromB64u(room), info }, hkdf, { name: "AES-GCM", length: 256 }, extractable, [
    "encrypt",
    "decrypt",
  ]);
}

const enc = new TextEncoder();
const dec = new TextDecoder();

async function seal(key: CryptoKey, aad: string, text: string): Promise<{ iv: string; c: string }> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const c = await subtle().encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, enc.encode(text));
  return { iv: b64u(iv), c: b64u(new Uint8Array(c)) };
}

/** null when it doesn't open with this key and additional data (tampered, replayed, or not ours). */
async function unseal(key: CryptoKey, aad: string, f: { iv?: unknown; c?: unknown }): Promise<string | null> {
  if (typeof f.iv !== "string" || typeof f.c !== "string") return null;
  try {
    const p = await subtle().decrypt({ name: "AES-GCM", iv: fromB64u(f.iv), additionalData: enc.encode(aad) }, key, fromB64u(f.c));
    return dec.decode(p);
  } catch {
    return null;
  }
}

const proofAad = (room: string, phonePub: string) => `${room}|join|${phonePub}`;

// ---- pairing ----

/** The computer's side of a new pairing: the offer goes in the link, `accept` takes the phone's `join`. */
export async function startPairing(): Promise<{
  offer: PairingOffer;
  /** `use`: what the device says it joins for, inside the sealed proof; a link's own purpose counts before it. */
  accept: (frame: string) => Promise<{ key: CryptoKey; name: string; code: string; use: PairingUse } | null>;
}> {
  const room = random(16);
  const { pair, pub } = await keyPair();
  return {
    offer: { room, desktopKey: pub },
    async accept(frame) {
      const j = parse(frame);
      if (j?.t !== "join" || typeof j.pub !== "string" || j.pub.length > 200) return null;
      let key: CryptoKey;
      try {
        key = await derive(pair.privateKey, j.pub, room, pub, j.pub, true);
      } catch {
        return null;
      }
      const proof = await unseal(key, proofAad(room, j.pub), (j.proof ?? {}) as { iv?: unknown; c?: unknown });
      if (proof === null) return null;
      const said = parse(proof);
      const name = (said?.name as string | undefined)?.toString().slice(0, 60) || "Phone";
      return { key, name, code: await pairingCode(pub, j.pub), use: said?.use === "models" ? "models" : "code" };
    },
  };
}

/**
 * The phone's side: the `join` frame to send, and the shared key. Not extractable in a browser, where it stays in
 * IndexedDB; `extractable` only for a program that keeps it in a private file of its own (`ngtr`).
 */
export async function joinPairing(offer: PairingOffer, name: string, use: PairingUse = "code", extractable = false): Promise<{ frame: string; key: CryptoKey; code: string }> {
  if (!isRoom(offer.room)) throw new Error("This pairing link isn't complete. Scan the code again.");
  const { pair, pub } = await keyPair();
  const key = await derive(pair.privateKey, offer.desktopKey, offer.room, offer.desktopKey, pub, extractable);
  const proof = await seal(key, proofAad(offer.room, pub), JSON.stringify({ name: name.slice(0, 60), ...(use === "models" ? { use } : {}) }));
  return { frame: JSON.stringify({ t: "join", pub, proof }), key, code: await pairingCode(offer.desktopKey, pub) };
}

/**
 * Six digits both sides show when a browser asks through the account (docs/product/remote.md#pairing-through-your-account),
 * from both public keys, so the person can tell which request the computer's dialog is about. It is a check against
 * mix-ups, not a proof: whoever hands out the computer's key (the account service) could still swap it.
 */
export async function pairingCode(desktopPub: string, phonePub: string): Promise<string> {
  const h = new Uint8Array(await subtle().digest("SHA-256", enc.encode(`${INFO}|code|${desktopPub}|${phonePub}`)));
  const n = ((h[0] << 24) | (h[1] << 16) | (h[2] << 8) | h[3]) >>> 0;
  const d = String(n % 1_000_000).padStart(6, "0");
  return `${d.slice(0, 3)} ${d.slice(3)}`;
}

export const offerToFragment = (o: PairingOffer) => `v=1&r=${o.room}&k=${o.desktopKey}`;

export function offerFromFragment(hash: string): PairingOffer | null {
  const q = new URLSearchParams(hash.replace(/^#/, ""));
  const room = q.get("r");
  const desktopKey = q.get("k");
  return q.get("v") === "1" && isRoom(room) && desktopKey && /^[A-Za-z0-9_-]{40,120}$/.test(desktopKey) ? { room, desktopKey } : null;
}

export const exportKey = async (key: CryptoKey) => b64u(new Uint8Array(await subtle().exportKey("raw", key)));
export const importKey = (raw: string, extractable = false) =>
  subtle().importKey("raw", fromB64u(raw), { name: "AES-GCM", length: 256 }, extractable, ["encrypt", "decrypt"]);

function parse(s: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(s) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// ---- the channel ----

export interface Channel {
  /** A frame from the relay. Anything that doesn't open is dropped. */
  receive(frame: string): Promise<void>;
  /** Sends a message once the peer's connection is known; until then it waits. */
  send(text: string): Promise<void>;
  /** Starts (or restarts) this side's connection: a new nonce, sent to the peer. */
  open(): Promise<void>;
  /** Whether the peer's current connection is known (its `open` arrived). */
  peered(): boolean;
}

export interface ChannelOptions {
  room: string;
  key: CryptoKey;
  role: Role;
  /** Hands a frame to the relay. */
  post: (frame: string) => Promise<void>;
  onMessage: (text: string) => void;
  /** The peer started a new connection (the phone opened the page again, the computer restarted). */
  onPeer?: () => void;
}

export function createChannel(o: ChannelOptions): Channel {
  const out = o.role === "desktop" ? "d2p" : "p2d";
  const inn = o.role === "desktop" ? "p2d" : "d2p";
  let mine = "";
  let peer = "";
  let sent = 0;
  let got = 0;
  const waiting: (() => void)[] = [];
  // Frames go out and are opened one at a time, in order: counters must arrive increasing.
  let outQ: Promise<unknown> = Promise.resolve();
  let inQ: Promise<unknown> = Promise.resolve();
  const queued = <T>(q: "in" | "out", work: () => Promise<T>): Promise<T> => {
    const run = (q === "in" ? inQ : outQ).then(work, work);
    const settled = run.catch(() => {});
    if (q === "in") inQ = settled;
    else outQ = settled;
    return run;
  };
  const parts = new Map<string, { of: number; got: Map<number, string>; size: number }>();

  const sendOpen = () =>
    queued("out", async () => {
      const f = await seal(o.key, `${o.room}|${out}|open`, JSON.stringify({ nonce: mine, seen: peer }));
      await o.post(JSON.stringify({ t: "open", ...f }));
    });

  const sendFrame = (body: Record<string, unknown>) =>
    queued("out", async () => {
      const n = ++sent;
      const f = await seal(o.key, `${o.room}|${out}|${mine}|${peer}|${n}`, JSON.stringify(body));
      await o.post(JSON.stringify({ t: "f", n, ...f }));
    });

  const deliver = (text: string) => {
    try {
      o.onMessage(text);
    } catch {
      // the receiver's problem, not the channel's
    }
  };

  return {
    async open() {
      mine = random(16);
      sent = 0;
      got = 0;
      await sendOpen();
    },
    receive: (frame) => queued("in", () => take(frame)),
    peered: () => !!peer,
    async send(text) {
      if (!peer) await new Promise<void>((resolve) => waiting.push(resolve));
      if (text.length <= PART) return sendFrame({ t: "msg", text });
      const id = random(8);
      const of = Math.ceil(text.length / PART);
      for (let i = 0; i < of; i++)
        await sendFrame({
          t: "part",
          id,
          i,
          of,
          data: text.slice(i * PART, (i + 1) * PART),
        });
    },
  };

  async function take(frame: string): Promise<void> {
    if (frame.length > MAX_FRAME) return;
    const f = parse(frame);
    if (!f || !mine) return;
    if (f.t === "open") {
      const text = await unseal(o.key, `${o.room}|${inn}|open`, f);
      const m = text === null ? null : parse(text);
      if (!m || typeof m.nonce !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(m.nonce)) return;
      const fresh = m.nonce !== peer;
      if (fresh) {
        peer = m.nonce;
        sent = 0;
        got = 0;
        parts.clear();
      }
      // Answer with ours when the peer doesn't have it yet (it just connected, or we did). Queued before anything
      // `onPeer` sends, so the peer can read what follows. Not awaited: a relay that is down mustn't stop frames coming in.
      if (m.seen !== mine) sendOpen().catch(() => {});
      if (fresh) o.onPeer?.();
      for (const w of waiting.splice(0)) w();
      return;
    }
    if (f.t !== "f" || !peer || typeof f.n !== "number" || !Number.isSafeInteger(f.n) || f.n <= got) return;
    const text = await unseal(o.key, `${o.room}|${inn}|${peer}|${mine}|${f.n}`, f);
    if (text === null) return;
    got = f.n;
    const m = parse(text);
    if (!m) return;
    if (m.t === "msg" && typeof m.text === "string") return deliver(m.text);
    if (m.t === "part" && typeof m.id === "string" && typeof m.i === "number" && typeof m.of === "number" && typeof m.data === "string") {
      if (m.of < 1 || m.of > MAX_MESSAGE / PART + 1 || m.i < 0 || m.i >= m.of) return;
      const p = parts.get(m.id) ?? { of: m.of, got: new Map(), size: 0 };
      if (p.of !== m.of || p.got.has(m.i)) return;
      p.size += m.data.length;
      if (p.size > MAX_MESSAGE || parts.size > 8) return void parts.delete(m.id);
      p.got.set(m.i, m.data);
      parts.set(m.id, p);
      if (p.got.size === p.of) {
        parts.delete(m.id);
        deliver(Array.from({ length: p.of }, (_, i) => p.got.get(i) ?? "").join(""));
      }
    }
  }
}
