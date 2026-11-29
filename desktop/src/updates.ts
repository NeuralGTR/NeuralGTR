/**
 * Auto-update (docs/product/desktop.md#updates). The packaged app checks our static feed at launch and every four
 * hours, downloads in the background, then offers "Restart to update"; it never restarts on its own.
 * Squirrel.Mac installs only an update signed with the same Developer ID, so a tampered zip is refused.
 *
 * The feed's address is fixed at build time (`NEURALGTR_UPDATE_FEED` when running `npm run make`, written
 * to dist/build-info.json by scripts/build-info.mjs). Without one (local builds), updates are off. The
 * check sends only the app version and platform in the URL, nothing that identifies the user.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { app, autoUpdater, dialog } from "electron";

import { availableLocales, pickLocale, translator } from "./i18n.js";
import { updateFeedUrl } from "./policy.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const FOUR_HOURS = 4 * 60 * 60 * 1000;
const t = translator("desktop.updates", () => pickLocale(app.getPreferredSystemLanguages(), availableLocales()));

type State = "off" | "idle" | "checking" | "downloading" | "ready" | "error";
let state: State = "off";
let manual = false;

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
  // Squirrel works only for signed, packaged Mac (and Windows) builds.
  if (!feed || !app.isPackaged || !["darwin", "win32"].includes(process.platform)) return;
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
  const check = () => {
    if (state === "idle" || state === "error") autoUpdater.checkForUpdates();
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
  autoUpdater.checkForUpdates();
}
