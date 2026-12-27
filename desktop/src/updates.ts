/**
 * Auto-update (docs/product/desktop.md#updates). The packaged app checks the feed (the website's, built from the
 * latest GitHub Release) 10 seconds after launch and every four hours. On macOS and Windows Squirrel downloads the update
 * in the background (on Windows only the changes, when the release has a delta package), then the app offers "Restart
 * to update"; it never restarts on its own. Squirrel.Mac installs only an update signed with the same Developer ID, so a
 * tampered zip is refused. On Linux an AppImage downloads its replacement, checks it against the release's
 * SHA256SUMS.txt and swaps itself; a `.deb` or `.rpm` with our repository updates with the system's own updates, the
 * Snap and Flatpak through their stores, and any other copy is told once per version that a new one is out.
 *
 * Updates go out in stages (update-machine.ts, `heldByRollout`): a copy's random group, kept on this computer, decides
 * when in the rollout it is offered (over the feed's `rolloutDays`, set in the admin console; a week when it doesn't say); "Check for Updates…" gets it at once. The lifecycle is
 * the machine in update-machine.ts; this file is its driver. Settings → About reads the same state (`updates:status`,
the `updates:changed` event) and starts a check or the restart (`updates:check`, `updates:restart`); a check started
there shows its outcome in the page instead of in dialogs.
 *
 * Once the feed names the new NeuralGTR, the newest version of this app says so, and once the user's data was given to it
 * this one installs nothing any more (new-app.ts): it only says when a newer version of itself is out (`tellOfNewer`).
 *
 * The feed's address is fixed at build time (`NEURALGTR_UPDATE_FEED` when running `npm run make`, written
 * to dist/build-info.json by scripts/build-info.mjs). Without one (local builds), updates are off. The
 * check sends only the app version and platform in the URL, nothing that identifies the user. Counting copies is a
 * request of its own with its own switch (install-count.ts).
 */

import { createHash } from "node:crypto";
import { createWriteStream, existsSync, readFileSync, writeFileSync } from "node:fs";
import { access, chmod, constants, rename, rm } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

import { app, autoUpdater, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent, net, shell } from "electron";

import type { UpdateHow, UpdateView } from "@/lib/desktop/update-status";
import { parseWhatsNew, type WhatsNew } from "@/lib/desktop/whats-new";
import { newer } from "@/lib/semver";

import { appLocale } from "./app-locale.js";
import { translator } from "./i18n.js";
import { installCounting } from "./install-count.js";
import { heardOfNewApp, newApp, windowTitle } from "./new-app.js";
import { isAppUrl, updateFeedUrl } from "./policy.js";
import {
  answersInDialog,
  canCheck,
  type CheckBy,
  heldByRollout,
  isManual,
  type Latest,
  linuxInstall,
  type LinuxInstall,
  parseLatest,
  pickWhatsNew,
  ROLLOUT_GROUPS,
  rolloutGroup,
  sumFor,
  transition,
  type UpdateEvent,
  type UpdateState,
  whatsNewSince,
} from "./update-machine.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const FOUR_HOURS = 4 * 60 * 60 * 1000;
const t = translator("desktop.updates", appLocale);

let state: UpdateState = { status: "off" };
/** The feed's newest release as last read, and when the update server last answered: what Settings → About shows. */
let latest: Latest | null = null;
let checkedAt: number | null = null;
let how: UpdateHow = "auto";

/** What Settings → About shows (web/src/lib/desktop/update-status.ts). */
function view(): UpdateView {
  const version = app.getVersion();
  return {
    version,
    status: state.status,
    error: state.status === "error" ? state.message : null,
    checkedAt,
    newer: latest && newer(latest.version, version) ? { version: latest.version, name: latest.name, url: latest.url } : null,
    how,
    newApp: newApp(),
  };
}

function broadcast(): void {
  const v = view();
  for (const w of BrowserWindow.getAllWindows()) if (isAppUrl(w.webContents.getURL())) w.webContents.send("updates:changed", v);
}

function send(e: UpdateEvent): void {
  state = transition(state, e);
  if (e.type === "none" || e.type === "found" || e.type === "downloaded") checkedAt = Date.now();
  broadcast();
}

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));
/** Runs one check for the platform's updater, or after the move one that only tells; set when updates are on. */
let run: (manual: boolean) => Promise<void> = async () => {};
let look: (manual: boolean) => Promise<void> = async () => {};
/** Installs what is ready: Squirrel's update, or the AppImage already swapped in. */
let install: () => void = () => {};
/** The version Linux was last told about, so the notice comes once per version unless asked for. */
let told: string | null = null;

/** The update feed's address this build was made with (build-info.json), or null. */
export function buildFeed(): string | null {
  try {
    const info = JSON.parse(readFileSync(path.join(here, "build-info.json"), "utf8")) as { updateFeed?: string | null };
    return info.updateFeed ?? null;
  } catch {
    return null;
  }
}

/** This copy's rollout group, made once at random and kept in the app's data folder (never sent anywhere). */
function group(): number {
  const file = path.join(app.getPath("userData"), "update-group.json");
  try {
    const g = rolloutGroup(JSON.parse(readFileSync(file, "utf8")));
    if (g !== null) return g;
  } catch {
    // none yet
  }
  const g = Math.floor(Math.random() * ROLLOUT_GROUPS);
  try {
    writeFileSync(file, JSON.stringify({ group: g }));
  } catch {
    // unwritable: a new group next time, which only moves the day
  }
  return g;
}

async function fetchLatest(url: string): Promise<Latest> {
  const res = await net.fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(t("serverAnswered", { status: res.status }));
  const parsed = parseLatest(await res.json());
  if (!parsed) throw new Error(t("badAnswer"));
  latest = parsed;
  // A version that isn't the newest is updated first, and moves from there.
  heardOfNewApp(newer(parsed.version, app.getVersion()) ? null : parsed.native);
  for (const w of BrowserWindow.getAllWindows()) w.setTitle(windowTitle(w.webContents.getTitle()));
  return parsed;
}

/** Whether `release` waits for this copy's turn: only an automatic check of a version newer than this one. */
const waits = (release: Latest, manual: boolean) =>
  !manual && newer(release.version, app.getVersion()) && heldByRollout(group(), release.date, Date.now(), release.rolloutDays ?? undefined);

/** The feed's notes address for this version, set when updates are on; and whether this copy ran before this launch. */
let notesUrl: string | null = null;
let usedBefore = false;
const seenFile = () => path.join(app.getPath("userData"), "whats-new.json");

function readSeen(): unknown {
  try {
    return JSON.parse(readFileSync(seenFile(), "utf8"));
  } catch {
    return null;
  }
}

function writeSeen(): void {
  try {
    writeFileSync(seenFile(), JSON.stringify({ seen: app.getVersion() }));
  } catch {
    // unwritable: the dialog may show again next launch
  }
}

/** The notes to show once after an update, or null: nothing new, updates off, or the feed didn't answer (asked again next launch). */
async function whatsNew(): Promise<WhatsNew | null> {
  const ask = whatsNewSince(readSeen(), usedBefore, app.getVersion());
  if (!ask || !notesUrl) return null;
  try {
    const res = await net.fetch(notesUrl, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const all = parseWhatsNew(await res.json());
    const notes = all && pickWhatsNew(all, ask.since);
    // The feed answered with no release to show: nothing will come for this version, so don't ask again.
    if (!notes) writeSeen();
    return notes;
  } catch {
    return null;
  }
}

/** Whether updates are on in this build (Help → Troubleshooting). */
export const updatesEnabled = () => state.status !== "off";
/** Whether an update may be about to take this app's place. */
export const updating = () => !newApp()?.moved && (state.status === "checking" || state.status === "downloading" || state.status === "ready");
/** Once the user moved to the new app: the windows are told, and nothing is installed any more. */
export const movedAway = broadcast;

/** While the user's data is copied for the new app no check starts: an update could take the new one's place. One that was due runs after. */
let held = false;
let due: CheckBy | null = null;
export function holdUpdates(on: boolean): void {
  held = on;
  const by = due;
  due = null;
  if (!on && by) start(by);
}

function start(by: CheckBy): void {
  if (!canCheck(state)) return;
  if (held) {
    due = by;
    return;
  }
  send({ type: "check", by });
  void (newApp()?.moved ? look : run)(by !== "auto");
}

/** Settings → About's calls: the state, a check, the restart. Only NeuralGTR's own page may make them. */
function handleCalls(): void {
  const handle = (channel: string, fn: () => { ok: true; value: unknown } | { ok: false; error: string }) =>
    ipcMain.handle(channel, (e: IpcMainInvokeEvent) => {
      if (!isAppUrl(e.senderFrame?.url ?? "")) throw new Error("Only NeuralGTR's own page can do this.");
      return fn();
    });
  handle("updates:status", () => ({ ok: true, value: view() }));
  handle("updates:check", () => {
    if (state.status === "off") return { ok: false, error: t("off") };
    start("settings");
    return { ok: true, value: view() };
  });
  handle("updates:restart", () => {
    if (state.status !== "ready") return { ok: false, error: t("notReady") };
    install();
    return { ok: true, value: null };
  });
  ipcMain.handle("updates:whats-new", async (e: IpcMainInvokeEvent) => {
    if (!isAppUrl(e.senderFrame?.url ?? "")) throw new Error("Only NeuralGTR's own page can do this.");
    return { ok: true, value: await whatsNew() };
  });
  handle("updates:whats-new-seen", () => {
    writeSeen();
    return { ok: true, value: null };
  });
}

export function installUpdates(): void {
  // Counted as the system this build is for; the switch in Settings works in every build.
  installCounting(app.isPackaged ? (updateFeedUrl(buildFeed(), process.platform, process.arch, app.getVersion())?.count ?? null) : null);
  // An Intel Mac build running under Rosetta on Apple silicon asks for the Apple silicon app, so its next update makes
  // it native. Only on macOS: Squirrel.Windows can't swap an x64 install for an arm64 one.
  const arch = process.platform === "darwin" && app.runningUnderARM64Translation ? "arm64" : process.arch;
  const feed = updateFeedUrl(buildFeed(), process.platform, arch, app.getVersion());
  // Read before the first check makes the rollout group: a copy with one ran before. A fresh install records its
  // version at once, so its first update shows what changed.
  usedBefore = existsSync(path.join(app.getPath("userData"), "update-group.json"));
  if (readSeen() === null && !usedBefore) writeSeen();
  handleCalls();
  if (!feed || !app.isPackaged) return;
  notesUrl = feed.notes;
  look = (manual) => tellOfNewer(feed.latest, manual);
  if (process.platform === "linux") {
    const kind = linuxInstall(process.env, existsSync);
    how = kind;
    run = (manual) => linuxCheck(feed.latest, kind, manual);
    install = () => {
      app.relaunch({ execPath: process.env.APPIMAGE });
      app.quit();
    };
  } else if (feed.squirrel && (process.platform === "darwin" || process.platform === "win32")) {
    try {
      autoUpdater.setFeedURL(process.platform === "darwin" ? { url: feed.squirrel, serverType: "json" } : { url: feed.squirrel });
    } catch {
      return;
    }
    watchSquirrel();
    run = (manual) => squirrelCheck(feed.latest, manual);
    install = () => autoUpdater.quitAndInstall();
  } else {
    return;
  }
  send({ type: "enabled" });
  setTimeout(() => start("auto"), 10_000);
  setInterval(() => start("auto"), FOUR_HOURS).unref();
}

function watchSquirrel(): void {
  autoUpdater.on("update-available", () => send({ type: "found" }));
  autoUpdater.on("update-not-available", () => {
    const dialogs = answersInDialog(state);
    send({ type: "none" });
    if (dialogs) void dialog.showMessageBox({ message: t("upToDate"), detail: t("version", { version: app.getVersion() }) });
  });
  autoUpdater.on("error", (err) => {
    const dialogs = answersInDialog(state);
    send({ type: "failed", message: err.message });
    if (dialogs) dialog.showErrorBox(t("checkFailed"), err.message);
  });
  autoUpdater.on("update-downloaded", (_e, notes, name) => {
    // Settings shows its own Restart button; a check it started doesn't also pop up a dialog.
    const settings = isManual(state) && !answersInDialog(state);
    send({ type: "downloaded" });
    if (!settings) offerRestart(name || null, typeof notes === "string" ? notes : "");
  });
}

/** macOS and Windows: the rollout decides first, then Squirrel checks, downloads and reports through its events. */
async function squirrelCheck(latestUrl: string, manual: boolean): Promise<void> {
  // Read for the rollout, and for Settings → About to name the newest version.
  try {
    if (waits(await fetchLatest(latestUrl), manual)) {
      send({ type: "none" });
      return;
    }
  } catch {
    // The feed also answers Squirrel's own request: let that check report a failure.
  }
  autoUpdater.checkForUpdates();
}

function offerRestart(name: string | null, notes: string): void {
  void dialog
    .showMessageBox({
      type: "info",
      message: t("ready", { name: name || t("readyFallbackName") }),
      detail: `${notes ? notes.slice(0, 600) + "\n\n" : ""}${t("restartDetail")}`,
      buttons: [t("restartNow"), t("later")],
      defaultId: 1,
      cancelId: 1,
    })
    .then(({ response }) => {
      if (response === 0) install();
    });
}

/** The menu's "Check for Updates…": answers in dialogs. */
export function checkForUpdatesNow(): void {
  if (state.status === "off") {
    void dialog.showMessageBox({ message: t("off"), detail: t("offDetail") });
    return;
  }
  if (state.status === "ready") {
    install();
    return;
  }
  if (state.status === "checking" || state.status === "downloading") {
    void dialog.showMessageBox({ message: state.status === "checking" ? t("checking") : t("downloading") });
    return;
  }
  start("menu");
}

/** Says that `release` is out, with its page to download it; on its own only once per version. */
async function offerDownload(release: Latest, manual: boolean, message: string, detail: string): Promise<void> {
  if (!manual && told === release.version) return;
  told = release.version;
  const { response } = await dialog.showMessageBox({ type: "info", message, detail, buttons: [t("download"), t("later")], defaultId: 0, cancelId: 1 });
  if (response === 0) void shell.openExternal(release.url);
}

/** After the move, on every system: reads the feed and says when a newer version of this app is out. It installs nothing. */
async function tellOfNewer(latestUrl: string, manual: boolean): Promise<void> {
  const dialogs = answersInDialog(state);
  let release: Latest;
  try {
    release = await fetchLatest(latestUrl);
  } catch (err) {
    send({ type: "failed", message: reason(err) });
    if (dialogs) dialog.showErrorBox(t("checkFailed"), reason(err));
    return;
  }
  send({ type: "none" });
  // The system's updates still install it.
  const others = how === "repository" || how === "store";
  if (!newer(release.version, app.getVersion()) || others) {
    if (dialogs) void dialog.showMessageBox({ message: t("moved"), detail: t("movedDetail") });
    return;
  }
  if (waits(release, manual) || (manual && !dialogs)) return;
  const detail = [t("earlierOutDetail"), ...(process.platform === "darwin" ? [t("earlierOutOnMac")] : [])].join("\n\n");
  await offerDownload(release, manual, t("earlierOut", { version: release.version }), detail);
}

/**
 * An AppImage replaces itself: the new one is downloaded beside it, checked against the release's SHA256SUMS.txt, made
 * executable and renamed over the running file (which keeps running from the old one until the restart). Returns false
 * when the AppImage's folder can't be written to, so the app falls back to saying a new version is out.
 */
async function replaceAppImage(release: Latest): Promise<boolean> {
  const target = process.env.APPIMAGE;
  if (!target || !release.appimage || !release.sums) return false;
  try {
    await access(path.dirname(target), constants.W_OK);
  } catch {
    return false;
  }
  const sums = await net.fetch(release.sums, { signal: AbortSignal.timeout(30_000) });
  if (!sums.ok) throw new Error(t("serverAnswered", { status: sums.status }));
  const want = sumFor(await sums.text(), decodeURIComponent(path.posix.basename(new URL(release.appimage).pathname)));
  if (!want) throw new Error(t("badAnswer"));
  const res = await net.fetch(release.appimage, { signal: AbortSignal.timeout(60 * 60_000) });
  if (!res.ok || !res.body) throw new Error(t("serverAnswered", { status: res.status }));
  const temp = `${target}.download`;
  const hash = createHash("sha256");
  try {
    const hashing = new Transform({ transform: (chunk: Buffer, _enc, done) => (hash.update(chunk), done(null, chunk)) });
    await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), hashing, createWriteStream(temp, { mode: 0o755 }));
    if (hash.digest("hex") !== want) throw new Error(t("checksumMismatch"));
    await chmod(temp, 0o755);
    await rename(temp, target);
  } catch (err) {
    await rm(temp, { force: true });
    throw err;
  }
  return true;
}

/** Linux: read `latest.json`, then update as this copy was installed (`linuxInstall`). */
async function linuxCheck(latestUrl: string, kind: LinuxInstall, manual: boolean): Promise<void> {
  // Only the menu's check answers in dialogs; Settings shows the same outcome in the page.
  const dialogs = answersInDialog(state);
  let release: Latest;
  try {
    release = await fetchLatest(latestUrl);
  } catch (err) {
    send({ type: "failed", message: reason(err) });
    if (dialogs) dialog.showErrorBox(t("checkFailed"), reason(err));
    return;
  }
  if (!newer(release.version, app.getVersion())) {
    send({ type: "none" });
    if (dialogs) void dialog.showMessageBox({ message: t("upToDate"), detail: t("version", { version: app.getVersion() }) });
    return;
  }
  if (waits(release, manual)) {
    send({ type: "none" });
    return;
  }
  const name = release.name ?? t("readyFallbackName");
  if (kind === "appimage" && release.appimage) {
    send({ type: "found" });
    try {
      if (await replaceAppImage(release)) {
        send({ type: "downloaded" });
        if (!manual || dialogs) offerRestart(release.name, "");
        return;
      }
    } catch (err) {
      send({ type: "failed", message: reason(err) });
      if (dialogs) dialog.showErrorBox(t("checkFailed"), reason(err));
      return;
    }
  }
  send({ type: "none" });
  if (kind === "repository" || kind === "store") {
    // The system's updates install it; only a check from the menu says so in a dialog.
    if (dialogs) void dialog.showMessageBox({ type: "info", message: t("available", { name }), detail: kind === "repository" ? t("repositoryDetail") : t("storeDetail") });
    return;
  }
  // Settings shows a Download button itself; the automatic notice still comes once per version.
  if (manual && !dialogs) return;
  await offerDownload(release, manual, t("available", { name }), t("availableDetail", { version: app.getVersion() }));
}
