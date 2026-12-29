/**
 * The built-in browser's profile for websites (docs/product/code.md#the-browser-profile): one Chromium session kept on
 * disk (`Partitions/browser` in the app's own data, cookies encrypted with the system keychain by the
 * EnableCookieEncryption fuse), apart from the app's own session and from the isolated localhost mode's.
 *
 * It is where the user is signed in, so everything a page may ask of it is decided here: which requests go out
 * (nothing to this computer, the local network only for its own pages), permissions, downloads and clearing it.
 */

import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { app, dialog, session, shell, systemPreferences, type DownloadItem, type OnBeforeRequestListenerDetails, type Session, type WebContents } from "electron";

import type { BrowserDownload } from "@/lib/browser/state";
import { siteOf } from "@/lib/browser/policy";
import { loadNetworkSettings } from "@/lib/network/corporate";

import { execFile } from "../start.js";
import { appLocale } from "../app-locale.js";
import { translator } from "../i18n.js";
import { chromiumProxy } from "../network.js";
import { forgetApprovals } from "./browser-approvals.js";
import { appWindow, askNative, inTurn, plain } from "./browser-dialogs.js";
import { loadExtensions } from "./browser-extensions.js";
import { clearHistory, heldDownloads } from "./browser-store.js";
import { reachOfNamed } from "./browser-reach.js";
import { downloadSite, permissionFor, requestAllowed, safeFileName, siteLabel, type AskedPermission, type Reach } from "./browser-web-rules.js";

const t = translator("desktop.browser", appLocale);

/** What the browser tells its tabs' owner (browser.ts): which pages the user sees now, and that a list changed. */
export interface ProfileHooks {
  /** Whether this page is a tab the panel shows right now: only such a page may ask the user for something. */
  shown: (wc: WebContents) => boolean;
  changed: () => void;
}
let hooks: ProfileHooks = { shown: () => false, changed: () => {} };
export const setProfileHooks = (h: ProfileHooks) => void (hooks = h);

let made: Promise<Session> | null = null;
let ready: Session | null = null;

/** The profile's session, set up once: its rules are in place before any page loads in it. */
export function webSession(): Promise<Session> {
  made ??= setUp().catch((e: unknown) => {
    // Never half set up: the next page tries again.
    made = null;
    throw e;
  });
  return made;
}

async function setUp(): Promise<Session> {
  const s = session.fromPartition("persist:browser");
  s.setPermissionRequestHandler((wc, permission, answer, details) => {
    void permissionAnswer(s, wc, permission, details as PermissionDetails).then(answer, () => answer(false));
  });
  s.setPermissionCheckHandler((_wc, permission, origin, details) => {
    const kind = permissionFor(permission, { mediaTypes: details.mediaType === "audio" ? ["audio"] : details.mediaType ? ["video"] : undefined });
    if (kind === "allow" || kind === "refuse") return kind === "allow";
    return !!origin && granted.get(`${siteOf(origin)} ${kind}`) === true;
  });
  s.setDevicePermissionHandler(() => false);
  s.setDisplayMediaRequestHandler(null);
  s.on("will-download", (e, item, wc) => startDownload(e, item, wc));
  s.webRequest.onBeforeRequest((details, answer) => {
    void mayRequest(s, details).then(
      (ok) => answer({ cancel: !ok }),
      () => answer({ cancel: true }),
    );
  });
  // A company's proxy applies here too (docs/operations/corporate-networks.md); a broken setting was already reported.
  try {
    await s.setProxy(chromiumProxy(loadNetworkSettings(process.env)));
  } catch {
    // The system's settings, Electron's default.
  }
  // What an app that crashed left behind.
  await rm(heldDownloads(), { recursive: true, force: true }).catch(() => undefined);
  await mkdir(heldDownloads(), { recursive: true, mode: 0o700 });
  await loadExtensions(s);
  ready = s;
  return s;
}

// ---------- requests ----------

const RESOLVED_MS = 30_000;
const resolved = new Map<string, { at: number; reach: Promise<Reach> }>();

/** Where a host leads, looked up in the session's own resolver. */
function reachOf(s: Session, hostname: string): Promise<Reach> {
  const old = resolved.get(hostname);
  if (old && Date.now() - old.at < RESOLVED_MS) return old.reach;
  if (resolved.size > 2000) resolved.clear();
  const reach = reachOfNamed(hostname, async (h) => (await s.resolveHost(h)).endpoints.map((e) => e.address));
  resolved.set(hostname, { at: Date.now(), reach });
  return reach;
}

const NETWORK = new Set(["http:", "https:", "ws:", "wss:"]);
/** Addresses that never leave the page's own process or an approved extension's own files. */
const INNER = new Set(["data:", "blob:", "about:", "chrome-extension:"]);

async function mayRequest(s: Session, d: OnBeforeRequestListenerDetails): Promise<boolean> {
  if (!URL.canParse(d.url)) return false;
  const u = new URL(d.url);
  if (!NETWORK.has(u.protocol)) return INNER.has(u.protocol);
  const to = await reachOf(s, u.hostname);
  if (to !== "private" || d.resourceType === "mainFrame") return requestAllowed({ to, mainFrame: d.resourceType === "mainFrame", from: [] });
  // Asking for the local network: the frame, the page around it and whoever began the request must all be on it.
  const urls = [d.frame?.url, d.frame?.top?.url, d.initiatorOrigin];
  const from = await Promise.all(
    urls.map((raw): Promise<Reach> => {
      if (!raw || !URL.canParse(raw)) return Promise.resolve("public");
      const f = new URL(raw);
      return f.protocol === "http:" || f.protocol === "https:" ? reachOf(s, f.hostname) : Promise.resolve("public");
    }),
  );
  return requestAllowed({ to, mainFrame: false, from });
}

// ---------- permissions ----------

type PermissionDetails = { isMainFrame?: boolean; requestingUrl?: string; mediaTypes?: readonly string[]; externalURL?: string };

/** What the user answered per site and permission, until the app quits. */
const granted = new Map<string, boolean>();

async function permissionAnswer(s: Session, wc: WebContents | null, permission: string, d: PermissionDetails): Promise<boolean> {
  const kind = permissionFor(permission, d);
  if (kind === "allow" || kind === "refuse") return kind === "allow";
  const url = d.requestingUrl ?? "";
  const site = siteOf(url);
  // Only the page itself, not one embedded in it, and only while the user looks at it.
  const asks = () => !!wc && !wc.isDestroyed() && hooks.shown(wc) && siteOf(wc.getURL()) === site;
  if (!site || d.isMainFrame === false || !asks()) return false;
  const key = `${site} ${kind}`;
  if (kind !== "mail" && granted.has(key)) return granted.get(key)!;
  const where = plain(siteLabel(url), 200);
  const answer = await askNative({ message: question(kind, where), detail: kind === "mail" ? plain(d.externalURL ?? "", 300) : t("permissionDetail"), buttons: [t("allow"), t("dontAllow")], still: asks });
  const ok = answer === 0 && asks();
  if (kind !== "mail") {
    granted.set(key, ok);
    hooks.changed();
  }
  if (ok && kind === "microphone" && process.platform === "darwin") return systemPreferences.askForMediaAccess("microphone");
  return ok;
}

function question(kind: AskedPermission, site: string): string {
  switch (kind) {
    case "microphone":
      return t("askMicrophone", { site });
    case "location":
      return t("askLocation", { site });
    case "notifications":
      return t("askNotifications", { site });
    case "clipboard":
      return t("askClipboard", { site });
    case "mail":
      return t("askMail", { site });
  }
}

export const permissionList = () =>
  [...granted].map(([k, allowed]) => {
    const [site, permission] = k.split(" ");
    return { site, permission: permission as AskedPermission, allowed };
  });
export const forgetPermission = (site: string, permission: string) => void granted.delete(`${site} ${permission}`);

// ---------- downloads ----------

const downloads = new Map<string, { info: BrowserDownload; item: DownloadItem | null; saved: string }>();
export const downloadList = (): BrowserDownload[] => [...downloads.values()].map((d) => d.info).reverse();

/**
 * A download waits, paused, in the app's own folder until the user picked where to save it in the system's dialog;
 * a no deletes it. It is never opened by the app, and keeps the system's "from the internet" mark.
 */
function startDownload(e: { preventDefault: () => void }, item: DownloadItem, wc: WebContents | null) {
  // One question at a time: a page that starts a pile of downloads gets the first.
  if (!wc || [...downloads.values()].some((d) => d.info.state === "asking")) return e.preventDefault();
  const id = randomUUID();
  const name = safeFileName(item.getFilename());
  const staged = path.join(heldDownloads(), id);
  item.setSavePath(staged);
  item.pause();
  const info: BrowserDownload = { id, name, site: downloadSite(item.getURL()) ?? t("downloadUnknown"), state: "asking", received: 0, total: item.getTotalBytes() };
  const d = { info, item: item as DownloadItem | null, saved: "" };
  downloads.set(id, d);
  while (downloads.size > 50) downloads.delete(downloads.keys().next().value!);
  const set = (state: BrowserDownload["state"]) => {
    info.state = state;
    hooks.changed();
  };
  let ended: "completed" | "cancelled" | "interrupted" | null = null;
  const finish = async () => {
    d.item = null;
    if (ended !== "completed" || !d.saved) {
      await rm(staged, { force: true }).catch(() => undefined);
      return set(ended === "interrupted" ? "failed" : "cancelled");
    }
    try {
      // Before it has its name, so that nobody finds it without the mark.
      await markFromInternet(staged);
      await rename(staged, d.saved).catch(async () => {
        await copyFile(staged, d.saved);
        await rm(staged, { force: true });
      });
      info.unmarked = !(await isMarked(d.saved));
      set("done");
    } catch {
      set("failed");
    }
  };
  item.on("updated", () => {
    info.received = item.getReceivedBytes();
    info.total = item.getTotalBytes();
    hooks.changed();
  });
  item.once("done", (_e, state) => {
    ended = state;
    info.received = item.getReceivedBytes();
    if (d.saved || state !== "completed") void finish();
  });
  hooks.changed();
  void inTurn(async () => {
    if (ended && ended !== "completed") return;
    const win = appWindow();
    const opts = { title: t("downloadTitle", { site: plain(info.site, 200) }), message: t("downloadTitle", { site: plain(info.site, 200) }), defaultPath: path.join(app.getPath("downloads"), name) };
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) {
      if (ended) await finish();
      else item.cancel();
      return set("cancelled");
    }
    d.saved = r.filePath;
    if (ended) return finish();
    set("running");
    item.resume();
  }).catch(() => {
    if (!ended) item.cancel();
    set("failed");
  });
}

/** The mark that makes Windows and macOS warn before a downloaded program first runs. Electron sets neither itself. */
async function markFromInternet(file: string): Promise<void> {
  if (process.platform === "win32") await writeFile(`${file}:Zone.Identifier`, "[ZoneTransfer]\r\nZoneId=3\r\n").catch(() => undefined);
  if (process.platform === "darwin")
    await promisify(execFile)("/usr/bin/xattr", ["-w", "com.apple.quarantine", `0083;${Math.floor(Date.now() / 1000).toString(16)};NeuralGTR;`, file]).catch(() => undefined);
}

/** Whether the system will warn. Not on a disk that keeps no such marks, as many USB sticks. Linux has none. */
async function isMarked(file: string): Promise<boolean> {
  if (process.platform === "win32") return readFile(`${file}:Zone.Identifier`, "utf8").then((m) => /^ZoneId=3\s*$/m.test(m), () => false);
  if (process.platform === "darwin") return promisify(execFile)("/usr/bin/xattr", ["-p", "com.apple.quarantine", file]).then(() => true, () => false);
  return true;
}

export function cancelDownload(id: string): void {
  const d = downloads.get(id);
  if (d?.info.state === "running") d.item?.cancel();
}
export function showDownload(id: string): void {
  const d = downloads.get(id);
  if (d?.info.state === "done") shell.showItemInFolder(d.saved);
}

// ---------- clearing and quitting ----------

/** Signs the browser out of everything: cookies, storage, caches, saved answers and history. Asked natively first. */
export async function clearProfile(closeTabs: () => void): Promise<boolean> {
  const answer = await askNative({ message: t("clearTitle"), detail: t("clearDetail"), buttons: [t("clear"), t("cancel")] });
  if (answer !== 0) return false;
  const s = await webSession();
  closeTabs();
  await s.closeAllConnections();
  for (const d of downloads.values()) d.item?.cancel();
  // Before what the app remembers itself: when the profile can't be cleared, nothing is forgotten.
  await s.clearData();
  downloads.clear();
  granted.clear();
  forgetApprovals();
  await clearHistory();
  await s.clearStorageData();
  await s.clearCache();
  await s.clearAuthCache();
  await s.clearHostResolverCache();
  await s.clearCodeCaches({});
  await s.cookies.flushStore();
  hooks.changed();
  return true;
}

/** Writes the cookies that are still in memory (the app is quitting, or an import ended). */
export const flushProfile = async (): Promise<void> => ready?.cookies.flushStore();
