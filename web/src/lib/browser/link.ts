/**
 * The link between the browser extension and the desktop app or ngtr (docs/product/browser-extension.md#connecting-the-desktop-app-and-ngtr):
 * the app listens on a loopback WebSocket, the extension connects to it. Both sides prove they hold the same secret
 * before anything else is said, so neither a local program squatting the port (posing as the app) nor a web page
 * (which can't send a chrome-extension:// Origin) can drive the browser:
 *
 *   ext -> app  { type: "hi", nonce, ids, account }  ids: the links the extension has (or pair: true, a new pairing);
 *                                                   account: it is signed in and holds the account's key
 *   app -> ext  { type: "proof", id, nonce, mac }    mac over "app|<ext nonce>|<app nonce>" with the link's token
 *                                                   (or the code; or the account key, with account: true)
 *   ext -> app  { type: "proof", mac }               mac over "ext|<ext nonce>|<app nonce>"
 *   app -> ext  { type: "ready", id, name } | { type: "paired", id, token, name }
 *
 * after which the app sends ToExtension messages and the extension answers with FromExtension (tools.ts). A pairing's
 * secret is the 8-character code the app shows, typed into the extension: it never crosses the socket, so a squatter
 * that sees the attempt learns nothing it can use. Or, when both are signed in to the same NeuralGTR account, the
 * account's browser-link key (`account: true` in "hi" and the app's proof; app/api/browser-link): the account pairs
 * them with no code, and the result is the same saved link with its own token. WebCrypto only, so the extension (a
 * service worker) and Node share it.
 */

export interface BrowserLinkStatus {
  /** The port the app listens on, or null when none was free (`error` says so). */
  port: number | null;
  error?: string;
  /** A pairing code waiting to be typed into the extension. */
  pairing?: { code: string; expires: number };
  /** Browsers connected now. */
  connected: { browser: string; version: string }[];
  /** Browsers paired with this app (connected or not). */
  paired: number;
  /** The app is signed in to an account, so a browser whose extension is signed in to the same one pairs by itself. */
  account?: boolean;
}

export interface BrowserCallResult {
  ok: boolean;
  output: string;
  image?: string;
}

/** The desktop app's port; ngtr takes the first free one after it. */
export const LINK_PORTS = [47391, 47392, 47393, 47394, 47395, 47396, 47397, 47398, 47399] as const;
export const LINK_PATH = "/neuralgtr-browser";

export type LinkHello = { type: "hi"; nonce: string; ids?: string[]; pair?: boolean; account?: boolean };
export type LinkProof = { type: "proof"; id?: string; nonce?: string; mac: string; account?: boolean };
export type LinkDone = { type: "ready"; id: string; name: string } | { type: "paired"; id: string; token: string; name: string } | { type: "no"; reason: string };

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export const randomNonce = () => b64(crypto.getRandomValues(new Uint8Array(18)));

/** A pairing code as typed (spaces, dash, lower case) as the key both sides use. */
export const codeKey = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The proof one side sends: HMAC-SHA256 over its role and both nonces. */
export async function linkMac(secret: string, role: "app" | "ext", extNonce: string, appNonce: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${role}|${extNonce}|${appNonce}`))));
}

/** Compares two proofs without leaking where they differ. */
export function sameMac(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Characters of a pairing code: no 0/O, 1/I/L look-alikes (extension/src/policy.ts PAIR_CODE). */
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** A new pairing code, shown as ABCD-EF23. */
export function newPairCode(): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  const s = [...r].map((x) => CODE_CHARS[x % CODE_CHARS.length]).join("");
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}
