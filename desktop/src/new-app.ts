/**
 * The new NeuralGTR, as this app knows it (docs/product/desktop.md#moving-to-the-native-app): the update feed names the release
 * to move to, and only to the newest version of this app. That is kept in the app's data, so the notice and the window's name
 * are the same without a network. Once the user's data was given to it, this app no longer updates itself: on a Mac both apps are
 * NeuralGTR.app, and an update of this one could take the new one's place.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { app } from "electron";

import type { NewApp } from "@/lib/desktop/update-status";

import { appLocale } from "./app-locale.js";
import { translator } from "./i18n.js";
import { nativeOf } from "./update-machine.js";

const say = translator("desktop.updates", appLocale);
const file = () => path.join(app.getPath("userData"), "new-app.json");

type Kept = { of: string; app: { version: string; url: string } | null; moved: boolean };

function kept(): Kept {
  try {
    const o = JSON.parse(readFileSync(file(), "utf8")) as Record<string, unknown> | null;
    return { of: String(o?.of), app: nativeOf(o?.app), moved: o?.moved === true };
  } catch {
    return { of: "", app: null, moved: false };
  }
}

function keep(k: Kept): void {
  try {
    writeFileSync(file(), JSON.stringify(k));
  } catch (e) {
    console.error("What is known of the new app couldn't be kept:", e);
  }
}

/** The release to move to; null while there is none, and before the move in a version that isn't the one it was named to. */
export function newApp(): NewApp | null {
  const k = kept();
  return k.app && (k.moved || k.of === app.getVersion()) ? { ...k.app, moved: k.moved } : null;
}

/** What the feed says now: `null` also takes back what it said before, but no move that was made. */
export function heardOfNewApp(named: { version: string; url: string } | null): void {
  const k = kept();
  if (!named && k.moved) return;
  if (JSON.stringify([k.app, k.of]) !== JSON.stringify([named, app.getVersion()])) keep({ of: app.getVersion(), app: named, moved: k.moved });
}

/** The user's data was given to it. */
export function moving(): void {
  const k = kept();
  if (newApp() && !k.moved) keep({ ...k, moved: true });
}

/** Whether the new app has been opened on this computer, as far as this one can see. */
export function newAppHere(): boolean {
  const data = "NeuralGTR Native";
  const folders = [path.dirname(app.getPath("userData"))];
  if (process.platform === "linux") folders.push(path.join(homedir(), ".config"), path.join(homedir(), ".var/app/com.neuralgtr.native/config"));
  return folders.some((f) => existsSync(path.join(f, data)));
}

/** Whether the new app is in one of the Mac's Applications folders. Both are NeuralGTR.app there, so its id says which one it is. */
export function newAppInApplications(): boolean {
  return ["/Applications", path.join(homedir(), "Applications")].some((folder) => {
    try {
      // Its text is the same in both kinds of property lists.
      return readFileSync(path.join(folder, "NeuralGTR.app/Contents/Info.plist")).includes("com.neuralgtr.native");
    } catch {
      return false;
    }
  });
}

/** A window's name: on Windows and Linux both apps are in the menu as NeuralGTR, so this one says that it is the earlier one. */
export const windowTitle = (title: string): string => (process.platform !== "darwin" && newApp() ? title.replace(/NeuralGTR$/, () => say("earlierName")) : title);
