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
 * on which of the first seven days after a release it is offered; "Check for Updates…" gets it at once. The lifecycle is
 * the machine in update-machine.ts; this file is its driver.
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

import { app, autoUpdater, dialog, net, shell } from "electron";

import { newer } from "@/lib/semver";

import { systemLocale, translator } from "./i18n.js";
import { installCounting } from "./install-count.js";
import { updateFeedUrl } from "./policy.js";
import {
  canCheck,
  heldByRollout,
  isManual,
  type Latest,
  linuxInstall,
  type LinuxInstall,
  parseLatest,
  ROLLOUT_GROUPS,
  rolloutGroup,
  sumFor,
  transition,
  type UpdateEvent,
  type UpdateState,
} from "./update-machine.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const FOUR_HOURS = 4 * 60 * 60 * 1000;
const t = translator("desktop.updates", () => systemLocale(app.getPreferredSystemLanguages()));

let state: UpdateState = { status: "off" };
const send = (e: UpdateEvent) => (state = transition(state, e));
/** Runs one check for the platform's updater; set when updates are on. */
let run: (manual: boolean) => Promise<void> = async () => {};
/** Installs what is ready: Squirrel's update, or the AppImage already swapped in. */
let install: () => void = () => {};
/** The version Linux was last told about, so the notice comes once per version unless asked for. */
let told: string | null = null;

function buildFeed(): string | null {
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
  const latest = parseLatest(await res.json());
  if (!latest) throw new Error(t("badAnswer"));
  return latest;
}

/** Whether `latest` waits for this copy's turn: only an automatic check of a version newer than this one. */
const waits = (latest: Latest, manual: boolean) => !manual && newer(latest.version, app.getVersion()) && heldByRollout(group(), latest.date, Date.now());

/** Whether updates are on in this build (Help → Troubleshooting). */
export const updatesEnabled = () => state.status !== "off";

function start(manual: boolean): void {
  if (!canCheck(state)) return;
  send({ type: "check", manual });
  void run(manual);
}

export function installUpdates(): void {
  // Counted as the system this build is for; the switch in Settings works in every build.
  installCounting(app.isPackaged ? (updateFeedUrl(buildFeed(), process.platform, process.arch, app.getVersion())?.count ?? null) : null);
  // An Intel Mac build running under Rosetta on Apple silicon asks for the Apple silicon app, so its next update makes
  // it native. Only on macOS: Squirrel.Windows can't swap an x64 install for an arm64 one.
  const arch = process.platform === "darwin" && app.runningUnderARM64Translation ? "arm64" : process.arch;
  const feed = updateFeedUrl(buildFeed(), process.platform, arch, app.getVersion());
  if (!feed || !app.isPackaged) return;
  if (process.platform === "linux") {
    const kind = linuxInstall(process.env, existsSync);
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
  setTimeout(() => start(false), 10_000);
  setInterval(() => start(false), FOUR_HOURS).unref();
}

function watchSquirrel(): void {
  autoUpdater.on("update-available", () => send({ type: "found" }));
  autoUpdater.on("update-not-available", () => {
    const manual = isManual(state);
    send({ type: "none" });
    if (manual) void dialog.showMessageBox({ message: t("upToDate"), detail: t("version", { version: app.getVersion() }) });
  });
  autoUpdater.on("error", (err) => {
    const manual = isManual(state);
    send({ type: "failed" });
    if (manual) dialog.showErrorBox(t("checkFailed"), err.message);
  });
  autoUpdater.on("update-downloaded", (_e, notes, name) => {
    send({ type: "downloaded" });
    offerRestart(name || null, typeof notes === "string" ? notes : "");
  });
}

/** macOS and Windows: the rollout decides first, then Squirrel checks, downloads and reports through its events. */
async function squirrelCheck(latestUrl: string, manual: boolean): Promise<void> {
  if (!manual) {
    try {
      if (waits(await fetchLatest(latestUrl), manual)) {
        send({ type: "none" });
        return;
      }
    } catch {
      // The feed also answers Squirrel's own request: let that check report a failure.
    }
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

/** The menu's "Check for Updates…". */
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
  start(true);
}

/**
 * An AppImage replaces itself: the new one is downloaded beside it, checked against the release's SHA256SUMS.txt, made
 * executable and renamed over the running file (which keeps running from the old one until the restart). Returns false
 * when the AppImage's folder can't be written to, so the app falls back to saying a new version is out.
 */
async function replaceAppImage(latest: Latest): Promise<boolean> {
  const target = process.env.APPIMAGE;
  if (!target || !latest.appimage || !latest.sums) return false;
  try {
    await access(path.dirname(target), constants.W_OK);
  } catch {
    return false;
  }
  const sums = await net.fetch(latest.sums, { signal: AbortSignal.timeout(30_000) });
  if (!sums.ok) throw new Error(t("serverAnswered", { status: sums.status }));
  const want = sumFor(await sums.text(), decodeURIComponent(path.posix.basename(new URL(latest.appimage).pathname)));
  if (!want) throw new Error(t("badAnswer"));
  const res = await net.fetch(latest.appimage, { signal: AbortSignal.timeout(60 * 60_000) });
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
  let latest: Latest;
  try {
    latest = await fetchLatest(latestUrl);
  } catch (err) {
    send({ type: "failed" });
    if (manual) dialog.showErrorBox(t("checkFailed"), err instanceof Error ? err.message : String(err));
    return;
  }
  if (!newer(latest.version, app.getVersion())) {
    send({ type: "none" });
    if (manual) void dialog.showMessageBox({ message: t("upToDate"), detail: t("version", { version: app.getVersion() }) });
    return;
  }
  if (waits(latest, manual)) {
    send({ type: "none" });
    return;
  }
  const name = latest.name ?? t("readyFallbackName");
  if (kind === "appimage" && latest.appimage) {
    send({ type: "found" });
    try {
      if (await replaceAppImage(latest)) {
        send({ type: "downloaded" });
        offerRestart(latest.name, "");
        return;
      }
    } catch (err) {
      send({ type: "failed" });
      if (manual) dialog.showErrorBox(t("checkFailed"), err instanceof Error ? err.message : String(err));
      return;
    }
  }
  send({ type: "none" });
  if (kind === "repository" || kind === "store") {
    // The system's updates install it; only a check asked for says so.
    if (manual) void dialog.showMessageBox({ type: "info", message: t("available", { name }), detail: kind === "repository" ? t("repositoryDetail") : t("storeDetail") });
    return;
  }
  if (!manual && told === latest.version) return;
  told = latest.version;
  const { response } = await dialog.showMessageBox({
    type: "info",
    message: t("available", { name }),
    detail: t("availableDetail", { version: app.getVersion() }),
    buttons: [t("download"), t("later")],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) void shell.openExternal(latest.url);
}
