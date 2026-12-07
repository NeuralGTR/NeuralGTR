/**
 * Auto-update (docs/product/desktop.md#updates). The packaged app checks the feed (the website's, built from the
 * latest GitHub Release) 10 seconds after launch and every four hours. On macOS and Windows it downloads in the
 * background, then offers "Restart to update"; it never restarts on its own. Squirrel.Mac installs only an update
 * signed with the same Developer ID, so a tampered zip is refused. Linux packages (deb, rpm, AppImage) have no updater,
 * so there the app says once per version that a new one is out and opens its download page.
 *
 * The feed's address is fixed at build time (`NEURALGTR_UPDATE_FEED` when running `npm run make`, written
 * to dist/build-info.json by scripts/build-info.mjs). Without one (local builds), updates are off. The
 * check sends only the app version and platform in the URL, nothing that identifies the user.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { app, autoUpdater, dialog, net, shell } from "electron";

import { newer } from "@/lib/semver";

import { systemLocale, translator } from "./i18n.js";
import { updateFeedUrl } from "./policy.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const FOUR_HOURS = 4 * 60 * 60 * 1000;
const t = translator("desktop.updates", () => systemLocale(app.getPreferredSystemLanguages()));

type State = "off" | "idle" | "checking" | "downloading" | "ready" | "error";
let state: State = "off";
let manual = false;
/** Starts a check (Squirrel's, or the Linux notice's); set when updates are on. */
let checkNow: () => void = () => {};

function buildFeed(): string | null {
  try {
    const info = JSON.parse(readFileSync(path.join(here, "build-info.json"), "utf8")) as { updateFeed?: string | null };
    return info.updateFeed ?? null;
  } catch {
    return null;
  }
}

/** Whether "Check for Updates…" can do anything in this build. */
export const updatesEnabled = () => state !== "off";

export function installUpdates(): void {
  const feed = updateFeedUrl(buildFeed(), process.platform, process.arch, app.getVersion());
  if (!feed || !app.isPackaged) return;
  if (process.platform === "linux") {
    state = "idle";
    checkNow = () => void linuxCheck(feed);
    setTimeout(() => (state === "idle" || state === "error") && checkNow(), 10_000);
    setInterval(() => (state === "idle" || state === "error") && checkNow(), FOUR_HOURS).unref();
    return;
  }
  // Squirrel works only for packaged Mac (signed) and Windows builds.
  if (!["darwin", "win32"].includes(process.platform)) return;
  try {
    autoUpdater.setFeedURL(process.platform === "darwin" ? { url: feed, serverType: "json" } : { url: feed });
  } catch {
    return;
  }
  state = "idle";
  autoUpdater.on("checking-for-update", () => (state = "checking"));
  autoUpdater.on("update-available", () => (state = "downloading"));
  autoUpdater.on("update-not-available", () => {
    state = "idle";
    if (manual) void dialog.showMessageBox({ message: t("upToDate"), detail: t("version", { version: app.getVersion() }) });
    manual = false;
  });
  autoUpdater.on("error", (err) => {
    state = "error";
    if (manual) dialog.showErrorBox(t("checkFailed"), err.message);
    manual = false;
  });
  autoUpdater.on("update-downloaded", (_e, notes, name) => {
    state = "ready";
    manual = false;
    void dialog
      .showMessageBox({
        type: "info",
        message: t("ready", { name: name || t("readyFallbackName") }),
        detail: `${typeof notes === "string" && notes ? notes.slice(0, 600) + "\n\n" : ""}${t("restartDetail")}`,
        buttons: [t("restartNow"), t("later")],
        defaultId: 1,
        cancelId: 1,
      })
      .then(({ response }) => {
        if (response === 0) autoUpdater.quitAndInstall();
      });
  });
  checkNow = () => autoUpdater.checkForUpdates();
  const check = () => {
    if (state === "idle" || state === "error") checkNow();
  };
  setTimeout(check, 10_000);
  setInterval(check, FOUR_HOURS).unref();
}

/** The menu's "Check for Updates…". */
export function checkForUpdatesNow(): void {
  if (state === "off") {
    void dialog.showMessageBox({ message: t("off"), detail: t("offDetail") });
    return;
  }
  if (state === "ready") {
    autoUpdater.quitAndInstall();
    return;
  }
  if (state === "checking" || state === "downloading") {
    void dialog.showMessageBox({ message: state === "checking" ? t("checking") : t("downloading") });
    return;
  }
  manual = true;
  checkNow();
}

/** The version Linux was last told about, so the notice comes once per version unless asked for. */
let told: string | null = null;

/** Linux: read `latest.json` ({ version, name, url }) and say when a newer version is out. */
async function linuxCheck(feed: string): Promise<void> {
  state = "checking";
  const asked = manual;
  manual = false;
  try {
    const res = await net.fetch(feed, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(t("serverAnswered", { status: res.status }));
    const info = (await res.json()) as { version?: unknown; name?: unknown; url?: unknown };
    const version = typeof info.version === "string" && /^\d+\.\d+\.\d+$/.test(info.version) ? info.version : null;
    const url = typeof info.url === "string" && info.url.startsWith("https://github.com/") ? info.url : null;
    if (!version || !url) throw new Error(t("badAnswer"));
    state = "idle";
    if (!newer(version, app.getVersion())) {
      if (asked) void dialog.showMessageBox({ message: t("upToDate"), detail: t("version", { version: app.getVersion() }) });
      return;
    }
    if (!asked && told === version) return;
    told = version;
    const name = typeof info.name === "string" && info.name.trim() ? info.name.trim().slice(0, 100) : t("readyFallbackName");
    const { response } = await dialog.showMessageBox({
      type: "info",
      message: t("available", { name }),
      detail: t("availableDetail", { version: app.getVersion() }),
      buttons: [t("download"), t("later")],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) void shell.openExternal(url);
  } catch (err) {
    state = "error";
    if (asked) dialog.showErrorBox(t("checkFailed"), err instanceof Error ? err.message : String(err));
  }
}
