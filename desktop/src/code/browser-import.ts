/**
 * Bringing sign-ins over from the user's Chrome, Edge, Firefox or Safari (docs/product/code.md#importing-sign-ins).
 * The user starts it in the panel, and two native questions come before anything is read: one before looking at which
 * sites the browser has cookies of (names only), one before taking the cookies of the sites they picked. The key comes
 * from the system's keychain, which asks the user itself.
 *
 * Cookie values live only in this file's functions, on their way into the profile's cookie store: never in a result, an
 * error or a log, so neither the page, the model nor a paired device can get one. Works on a copy in the app's own
 * data folder, deleted right after.
 */

import { access, copyFile, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { app, type Session } from "../app-host/system.js";

import type { ImportBlock, ImportLook, ImportResult, ImportSource } from "@/lib/browser/state";

import { execFile } from "../start.js";
import { appLocale } from "../app-locale.js";
import { translator } from "../i18n.js";
import { askNative, plain } from "./browser-dialogs.js";
import {
  BROWSERS,
  BROWSER_NAMES,
  LINUX_FIXED_PASSWORD,
  belongsTo,
  browserRoots,
  chromiumExpires,
  chromiumKey,
  chromiumSameSite,
  cookieVersion,
  decryptChromium,
  firefoxExpires,
  firefoxProfiles,
  firefoxSameSite,
  groupSites,
  parseBinaryCookies,
  toSet,
  type BrowserId,
  type FoundCookie,
} from "./browser-import-rules.js";

const t = translator("desktop.browser", appLocale);

export const MAX_IMPORT_SITES = 25;

type ImportProfile = Extract<ImportLook, { status: "sites" }>["profiles"][number];

class Blocked extends Error {
  readonly reason: ImportBlock;
  constructor(reason: ImportBlock) {
    super(reason);
    this.reason = reason;
  }
}

const there = (p: string) => access(p).then(() => true, () => false);
const denied = (e: unknown) => ["EPERM", "EACCES"].includes((e as NodeJS.ErrnoException)?.code ?? "");

async function rootOf(id: BrowserId): Promise<string | null> {
  for (const r of browserRoots(id, process.platform, os.homedir(), process.env)) if (await there(r)) return r;
  return null;
}

/** The browsers on this computer. Only looks whether their folders exist. */
export async function importSources(): Promise<ImportSource[]> {
  const out: ImportSource[] = [];
  for (const id of BROWSERS) {
    // macOS may hide even whether Safari's folder is there; Safari itself always is.
    if (id === "safari" ? process.platform !== "darwin" : !(await rootOf(id))) continue;
    out.push({ id, name: BROWSER_NAMES[id], blocked: process.platform === "win32" && (id === "chrome" || id === "edge") ? "appBound" : null });
  }
  return out;
}

/** What the user was shown, by browser: an import takes only from it, and only for a while. */
const looked = new Map<BrowserId, { at: number; stores: Map<string, { file: string; sites: Set<string> }> }>();
const LOOK_MS = 15 * 60_000;

/** Runs `fn` on a private copy of a database (the browser may be running and writing to it). */
async function withCopy<T>(file: string, fn: (db: import("node:sqlite").DatabaseSync) => T): Promise<T> {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const dir = await mkdtemp(path.join(app.getPath("userData"), "browser-import-"));
  try {
    const copy = path.join(dir, "cookies.sqlite");
    await copyFile(file, copy);
    // Without the write-ahead log the newest sign-ins would be missing.
    await copyFile(`${file}-wal`, `${copy}-wal`).catch(() => undefined);
    const db = new DatabaseSync(copy);
    try {
      return fn(db);
    } finally {
      db.close();
    }
  } catch (e) {
    if (e instanceof Blocked) throw e;
    throw new Blocked("unreadable");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Each profile's cookie file, with the name the browser shows for it. */
async function stores(id: BrowserId): Promise<{ id: string; name: string; file: string }[]> {
  if (id === "safari") {
    for (const dir of browserRoots(id, process.platform, os.homedir())) {
      const file = path.join(dir, "Cookies.binarycookies");
      try {
        await readFile(file);
        return [{ id: "safari", name: "Safari", file }];
      } catch (e) {
        if (denied(e)) throw new Blocked("safari");
      }
    }
    return [];
  }
  const root = await rootOf(id);
  if (!root) return [];
  const out: { id: string; name: string; file: string }[] = [];
  if (id === "firefox") {
    for (const p of firefoxProfiles(await readFile(path.join(root, "profiles.ini"), "utf8").catch(() => ""))) {
      const file = path.join(root, p.dir, "cookies.sqlite");
      if (await there(file)) out.push({ id: p.dir, name: p.name, file });
    }
    return out;
  }
  const state = await readFile(path.join(root, "Local State"), "utf8").then((s) => JSON.parse(s) as { profile?: { info_cache?: Record<string, { name?: string }> } }, () => null);
  for (const dir of await readdir(root).catch(() => [] as string[])) {
    if (dir !== "Default" && !/^Profile \d+$/.test(dir)) continue;
    for (const file of [path.join(root, dir, "Network", "Cookies"), path.join(root, dir, "Cookies")]) {
      if (!(await there(file))) continue;
      out.push({ id: dir, name: state?.profile?.info_cache?.[dir]?.name || dir, file });
      break;
    }
  }
  return out;
}

async function hostsIn(id: BrowserId, file: string): Promise<string[]> {
  if (id === "safari") return (parseBinaryCookies(await readFile(file)) ?? []).map((c) => c.host);
  const sql = id === "firefox" ? "SELECT host AS h FROM moz_cookies WHERE originAttributes = ''" : "SELECT host_key AS h FROM cookies";
  return withCopy(file, (db) => (db.prepare(sql).all() as { h: string }[]).map((r) => String(r.h)));
}

/** First question, then the names of the sites the browser has cookies of. No value is read. */
export async function lookForImport(id: BrowserId): Promise<ImportLook> {
  const source = (await importSources()).find((s) => s.id === id);
  if (!source) return { status: "blocked", reason: "empty" };
  if (source.blocked) return { status: "blocked", reason: source.blocked };
  if ((await askNative({ message: t("lookTitle", { browser: source.name }), detail: t("lookDetail", { browser: source.name }), buttons: [t("lookButton"), t("cancel")] })) !== 0) return { status: "refused" };
  try {
    const kept = new Map<string, { file: string; sites: Set<string> }>();
    const profiles: ImportProfile[] = [];
    for (const s of await stores(id)) {
      const sites = groupSites(await hostsIn(id, s.file));
      if (!sites.length) continue;
      kept.set(s.id, { file: s.file, sites: new Set(sites.map((x) => x.site)) });
      profiles.push({ id: s.id, name: plain(s.name, 80), sites });
    }
    if (!profiles.length) return { status: "blocked", reason: "empty" };
    looked.set(id, { at: Date.now(), stores: kept });
    return { status: "sites", browser: id, profiles };
  } catch (e) {
    return { status: "blocked", reason: e instanceof Blocked ? e.reason : "unreadable" };
  }
}

/** The browser's key from the system's keychain, which asks the user itself. The error never carries its output. */
const systemSecret = (file: string, args: string[]) =>
  new Promise<string>((resolve, reject) => {
    execFile(file, args, { timeout: 120_000, windowsHide: true }, (e, out) => {
      const secret = String(out).replace(/\r?\n$/, "");
      if (e || !secret) reject(new Blocked("keychain"));
      else resolve(secret);
    });
  });

function chromiumSecret(id: "chrome" | "edge"): Promise<string> {
  if (process.platform === "darwin") {
    const [service, account] = id === "chrome" ? ["Chrome Safe Storage", "Chrome"] : ["Microsoft Edge Safe Storage", "Microsoft Edge"];
    return systemSecret("/usr/bin/security", ["find-generic-password", "-w", "-s", service, "-a", account]);
  }
  return systemSecret("secret-tool", ["lookup", "application", id === "chrome" ? "chrome" : "microsoft-edge"]);
}

interface ChromiumRow {
  host: string;
  name: string;
  value: string;
  encrypted: Uint8Array;
  path: string;
  expires: number;
  secure: number;
  httpOnly: number;
  sameSite: number;
}

async function readCookies(id: BrowserId, file: string, wanted: (host: string) => boolean): Promise<{ cookies: FoundCookie[]; unread: number }> {
  if (id === "safari") {
    const all = parseBinaryCookies(await readFile(file));
    if (!all) throw new Blocked("unreadable");
    return { cookies: all.filter((c) => wanted(c.host)), unread: 0 };
  }
  if (id === "firefox")
    return withCopy(file, (db) => {
      // Containers and private windows have origin attributes: theirs aren't the site's ordinary sign-in.
      const rows = db.prepare("SELECT host, name, value, path, expiry, isSecure AS secure, isHttpOnly AS httpOnly, sameSite FROM moz_cookies WHERE originAttributes = ''").all() as unknown as {
        host: string; name: string; value: string; path: string; expiry: number; secure: number; httpOnly: number; sameSite: number;
      }[];
      return {
        cookies: rows.filter((r) => wanted(r.host)).map((r) => ({ host: r.host, name: r.name, value: r.value, path: r.path, secure: !!r.secure, httpOnly: !!r.httpOnly, expires: firefoxExpires(Number(r.expiry)), sameSite: firefoxSameSite(Number(r.sameSite)) })),
        unread: 0,
      };
    });
  const { rows, version } = await withCopy(file, (db) => {
    const columns = new Set((db.prepare("PRAGMA table_info(cookies)").all() as { name: string }[]).map((c) => c.name));
    // A partitioned cookie belongs to a site inside another one; without its partition it would be a different cookie.
    const whole = columns.has("top_frame_site_key") ? "WHERE top_frame_site_key = ''" : "";
    const all = db
      .prepare(`SELECT host_key AS host, name, value, encrypted_value AS encrypted, path, CASE WHEN has_expires THEN expires_utc / 1000000 ELSE 0 END AS expires, is_secure AS secure, is_httponly AS httpOnly, samesite AS sameSite FROM cookies ${whole}`)
      .all() as unknown as ChromiumRow[];
    return { rows: all.filter((r) => wanted(r.host)), version: Number((db.prepare("SELECT value FROM meta WHERE key = 'version'").get() as { value?: unknown } | undefined)?.value ?? 0) };
  });
  const versions = new Set(rows.filter((r) => r.encrypted.length).map((r) => cookieVersion(r.encrypted)));
  // Tied to the browser itself: not ours to undo.
  if (versions.has("v20") && !versions.has("v10") && !versions.has("v11")) throw new Blocked("appBound");
  const keys = new Map<string, Buffer>();
  if (process.platform === "darwin") {
    if (versions.has("v10")) keys.set("v10", chromiumKey(await chromiumSecret(id), "darwin"));
  } else if (process.platform === "linux") {
    keys.set("v10", chromiumKey(LINUX_FIXED_PASSWORD, "linux"));
    if (versions.has("v11")) keys.set("v11", chromiumKey(await chromiumSecret(id), "linux"));
  }
  const cookies: FoundCookie[] = [];
  let unread = 0;
  for (const r of rows) {
    const key = r.encrypted.length ? keys.get(cookieVersion(r.encrypted)) : undefined;
    const value = r.encrypted.length ? (key ? decryptChromium(r.encrypted, key, r.host, version) : null) : r.value;
    if (value === null) unread += 1;
    else cookies.push({ host: r.host, name: r.name, value, path: r.path, secure: !!r.secure, httpOnly: !!r.httpOnly, expires: chromiumExpires(Number(r.expires)), sameSite: chromiumSameSite(Number(r.sameSite)) });
  }
  for (const k of keys.values()) k.fill(0);
  return { cookies, unread };
}

/** Second question, naming every site picked, then their cookies go from that browser into the profile. */
export async function importCookies(s: Session, id: BrowserId, profile: string, picked: readonly string[]): Promise<ImportResult> {
  const look = looked.get(id);
  const store = look && Date.now() - look.at < LOOK_MS ? look.stores.get(profile) : undefined;
  const sites = [...new Set(picked)];
  // Only sites from the list the user was just shown.
  if (!store || !sites.length || sites.length > MAX_IMPORT_SITES || !sites.every((x) => store.sites.has(x))) return { status: "refused" };
  const keychain = id === "chrome" || id === "edge" ? `\n\n${t("importKeychain", { browser: BROWSER_NAMES[id] })}` : "";
  const answer = await askNative({
    message: t("importTitle", { count: sites.length, browser: BROWSER_NAMES[id] }),
    detail: `${sites.map((x) => plain(x, 100)).join("\n")}\n\n${t("importDetail")}${keychain}`,
    buttons: [t("importButton"), t("cancel")],
  });
  if (answer !== 0) return { status: "refused" };
  try {
    const { cookies, unread } = await readCookies(id, store.file, (host) => sites.some((x) => belongsTo(host, x)));
    const now = Date.now() / 1000;
    let imported = 0;
    let skipped = unread;
    for (const c of cookies) {
      if (c.expires !== null && c.expires <= now) continue;
      // Chromium refuses what a site couldn't have set itself; its message may hold the cookie, so it isn't kept.
      await s.cookies.set(toSet(c)).then(
        () => (imported += 1),
        () => (skipped += 1),
      );
    }
    await s.cookies.flushStore();
    return imported || skipped ? { status: "done", imported, skipped } : { status: "blocked", reason: "empty" };
  } catch (e) {
    return { status: "blocked", reason: e instanceof Blocked ? e.reason : "unreadable" };
  }
}
