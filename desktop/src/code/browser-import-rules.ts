/**
 * Bringing sign-ins over from another browser (docs/product/code.md#importing-sign-ins), the pure part: where each
 * browser keeps its cookies, how they are stored, and which belong to a site. Files, the keychain and the questions are
 * in browser-import.ts.
 *
 * Only what a browser lets its own user read is read, the way the system offers it. Chrome and Edge on Windows tie the
 * key to the browser itself (app-bound encryption): that is refused, not worked around.
 */

import { createDecipheriv, createHash, pbkdf2Sync, timingSafeEqual } from "node:crypto";
import path from "node:path";

export const BROWSERS = ["chrome", "edge", "firefox", "safari"] as const;
export type BrowserId = (typeof BROWSERS)[number];
export const isBrowserId = (v: unknown): v is BrowserId => BROWSERS.includes(v as BrowserId);
export const BROWSER_NAMES: Record<BrowserId, string> = { chrome: "Google Chrome", edge: "Microsoft Edge", firefox: "Firefox", safari: "Safari" };

/** The folders a browser keeps its profiles in, the likeliest first; empty where it doesn't exist or can't be read. */
export function browserRoots(id: BrowserId, platform: NodeJS.Platform, home: string, env: Record<string, string | undefined> = {}): string[] {
  const p = platform === "win32" ? path.win32 : path.posix;
  const local = env.LOCALAPPDATA || p.join(home, "AppData", "Local");
  const roaming = env.APPDATA || p.join(home, "AppData", "Roaming");
  const support = p.join(home, "Library", "Application Support");
  const config = env.XDG_CONFIG_HOME || p.join(home, ".config");
  switch (id) {
    case "chrome":
      return platform === "darwin" ? [p.join(support, "Google", "Chrome")] : platform === "win32" ? [p.join(local, "Google", "Chrome", "User Data")] : [p.join(config, "google-chrome")];
    case "edge":
      return platform === "darwin" ? [p.join(support, "Microsoft Edge")] : platform === "win32" ? [p.join(local, "Microsoft", "Edge", "User Data")] : [p.join(config, "microsoft-edge")];
    case "firefox":
      return platform === "darwin"
        ? [p.join(support, "Firefox")]
        : platform === "win32"
          ? [p.join(roaming, "Mozilla", "Firefox")]
          : [p.join(home, ".mozilla", "firefox"), p.join(config, "mozilla", "firefox"), p.join(home, "snap", "firefox", "common", ".mozilla", "firefox")];
    case "safari":
      return platform === "darwin" ? [p.join(home, "Library", "Containers", "com.apple.Safari", "Data", "Library", "Cookies"), p.join(home, "Library", "Cookies")] : [];
  }
}

export interface FoundCookie {
  /** As the browser keeps it: a leading dot means the site's subdomains get it too. */
  host: string;
  name: string;
  value: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  /** Seconds since 1970, or null for one that ends with the browser. */
  expires: number | null;
  sameSite: "unspecified" | "no_restriction" | "lax" | "strict";
}

// ---------- Chrome and Edge ----------

/** The key Chromium derives from the password in the system's keychain (macOS) or keyring (Linux). */
export const chromiumKey = (password: string, platform: "darwin" | "linux"): Buffer => pbkdf2Sync(password, "saltysalt", platform === "darwin" ? 1003 : 1, 16, "sha1");

/** Linux without a keyring: Chromium's own fixed password, which protects nothing. */
export const LINUX_FIXED_PASSWORD = "peanuts";

export const cookieVersion = (encrypted: Uint8Array): string => Buffer.from(encrypted.subarray(0, 3)).toString("latin1");

/** One value decrypted, or null when it isn't for this key. From database version 24 it is bound to its host. */
export function decryptChromium(encrypted: Uint8Array, key: Buffer, host: string, dbVersion: number): string | null {
  if (!/^v1[01]$/.test(cookieVersion(encrypted)) || encrypted.length < 19 || (encrypted.length - 3) % 16) return null;
  let plain: Buffer;
  try {
    const d = createDecipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
    plain = Buffer.concat([d.update(encrypted.subarray(3)), d.final()]);
  } catch {
    return null;
  }
  if (dbVersion >= 24) {
    if (plain.length < 32 || !timingSafeEqual(plain.subarray(0, 32), createHash("sha256").update(host).digest())) return null;
    plain = plain.subarray(32);
  }
  const text = plain.toString("utf8");
  return Buffer.from(text, "utf8").equals(plain) ? text : null;
}

export const chromiumSameSite = (v: number): FoundCookie["sameSite"] => (v === 0 ? "no_restriction" : v === 1 ? "lax" : v === 2 ? "strict" : "unspecified");
/** Firefox: 0 none, 1 lax, 2 strict, 256 unset. */
export const firefoxSameSite = chromiumSameSite;
/** Chromium counts microseconds from 1601; the query already divided them to seconds. */
export const chromiumExpires = (seconds1601: number): number | null => (seconds1601 > 0 ? seconds1601 - 11_644_473_600 : null);
/** Firefox counted seconds, and milliseconds in newer versions. */
export const firefoxExpires = (n: number): number | null => (n > 0 ? (n > 1e11 ? Math.floor(n / 1000) : n) : null);

/** Firefox's profiles, from `profiles.ini`: folders inside `root` only. */
export function firefoxProfiles(ini: string): { name: string; dir: string }[] {
  const out: { name: string; dir: string }[] = [];
  for (const block of ini.split(/^\[/m)) {
    if (!/^Profile\d+\]/.test(block)) continue;
    const get = (k: string) => new RegExp(`^${k}=(.*)$`, "m").exec(block)?.[1].trim();
    const dir = get("Path");
    if (dir && get("IsRelative") !== "0" && !dir.split(/[\\/]/).includes("..") && !path.isAbsolute(dir)) out.push({ name: get("Name") || dir, dir });
  }
  return out;
}

// ---------- Safari ----------

/** Safari's `Cookies.binarycookies`: pages of records, little-endian inside, dates from 2001. Null for another file. */
export function parseBinaryCookies(b: Buffer): FoundCookie[] | null {
  try {
    if (b.toString("latin1", 0, 4) !== "cook") return null;
    const pages = b.readUInt32BE(4);
    if (pages > 100_000) return null;
    let at = 8 + pages * 4;
    const out: FoundCookie[] = [];
    for (let i = 0; i < pages; i++) {
      const size = b.readUInt32BE(8 + i * 4);
      const page = b.subarray(at, at + size);
      at += size;
      const count = page.readUInt32LE(4);
      for (let c = 0; c < count; c++) {
        const start = page.readUInt32LE(8 + c * 4);
        const rec = page.subarray(start, start + page.readUInt32LE(start));
        const text = (offset: number) => {
          const from = rec.readUInt32LE(offset);
          const end = rec.indexOf(0, from);
          return rec.toString("utf8", from, end < 0 ? rec.length : end);
        };
        const flags = rec.readUInt32LE(8);
        const expires = rec.readDoubleLE(40);
        out.push({
          host: text(16),
          name: text(20),
          path: text(24) || "/",
          value: text(28),
          secure: !!(flags & 1),
          httpOnly: !!(flags & 4),
          expires: expires > 0 ? Math.floor(expires + 978_307_200) : null,
          sameSite: "unspecified",
        });
      }
    }
    return out;
  } catch {
    // Cut short or not what it says: nothing is taken from it.
    return null;
  }
}

// ---------- sites ----------

const bare = (host: string) => host.toLowerCase().replace(/^\./, "");
/** Hosts whose cookies are never offered: this computer's own (the localhost mode keeps none) and nameless ones. */
const offered = (host: string) => /^[^.\s/:]+(\.[^.\s/:]+)+$/.test(bare(host)) && !/(^|\.)localhost$/.test(bare(host)) && !/^[\d.]+$/.test(bare(host));

/** Whether a cookie's host is part of a site the user picked. */
export const belongsTo = (host: string, site: string): boolean => bare(host) === site || bare(host).endsWith(`.${site}`);

/** The sites a browser has cookies of, subdomains under the shortest name that has one itself, with their number. */
export function groupSites(hosts: readonly string[]): { site: string; cookies: number }[] {
  const counts = new Map<string, number>();
  for (const h of hosts) if (offered(h)) counts.set(bare(h).replace(/^www\./, ""), (counts.get(bare(h).replace(/^www\./, "")) ?? 0) + 1);
  const out = new Map<string, number>();
  for (const [name, n] of counts) {
    const parts = name.split(".");
    let site = name;
    for (let i = parts.length - 2; i > 0; i--) {
      const parent = parts.slice(i).join(".");
      if (counts.has(parent)) {
        site = parent;
        break;
      }
    }
    out.set(site, (out.get(site) ?? 0) + n);
  }
  return [...out].map(([site, cookies]) => ({ site, cookies })).sort((a, b) => a.site.localeCompare(b.site));
}

/** A cookie as the profile takes it (`cookies.set` in src/app-host/web-view.ts). Without a domain it stays with its exact host, as it was. */
export function toSet(c: FoundCookie) {
  const host = bare(c.host);
  return {
    url: `${c.secure ? "https" : "http"}://${host}${c.path.startsWith("/") ? c.path : "/"}`,
    name: c.name,
    value: c.value,
    path: c.path,
    secure: c.secure,
    httpOnly: c.httpOnly,
    sameSite: c.sameSite,
    ...(c.host.startsWith(".") ? { domain: c.host } : {}),
    ...(c.expires === null ? {} : { expirationDate: c.expires }),
  };
}
