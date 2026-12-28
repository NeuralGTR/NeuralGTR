/**
 * Unpacked extensions the user added to the built-in browser (docs/product/code.md#extensions-in-the-browser), for its
 * website profile only. The folder is picked in the system's dialog and copied into the app's own data before the
 * question is asked, so what runs is exactly what the user approved: a later change to the folder (by a project, a
 * command or the agent) changes nothing until it is added again. No store is used and nothing is downloaded.
 */

import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";

import { app, dialog, type Session } from "electron";

import type { BrowserExtensionInfo } from "@/lib/browser/state";

import { appLocale } from "../app-locale.js";
import { translator } from "../i18n.js";
import { appWindow, askNative, plain } from "./browser-dialogs.js";
import { ELECTRON_HAS, readManifest, type ExtensionFacts, type ExtensionPlace } from "./browser-extension-rules.js";
import { ToolError } from "./rules.js";

const t = translator("desktop.browser", appLocale);

const MAX_BYTES = 100_000_000;
const MAX_FILES = 5_000;

interface Kept {
  id: string;
  name: string;
  version: string;
  /** The user switched it off. */
  off?: true;
}

/** Where they run: Electron, or the native app's browser engine, which gets all of them when it starts. */
interface Home {
  has: ExtensionPlace;
  begin?: (s: Session, folders: string[]) => void;
  failed?: (folder: string) => boolean;
  /** One is gone, and what it had stored goes too. */
  removed?: (folder: string) => void;
}
let home: Home = { has: ELECTRON_HAS };
export const setExtensionHome = (h: Home): void => void (home = h);

const root = () => path.join(app.getPath("userData"), "browser-extensions");
const listFile = () => path.join(root(), "list.json");
const folder = (id: string) => path.join(root(), id);
/** So many of an extension's sites are named. */
const SHOWN = 12;
const UUID = /^[0-9a-f-]{36}$/;

function kept(): Kept[] {
  try {
    const raw = JSON.parse(readFileSync(listFile(), "utf8")) as Kept[];
    return raw.filter((e) => UUID.test(e?.id) && typeof e.name === "string" && typeof e.version === "string");
  } catch {
    return [];
  }
}
const save = (list: Kept[]) => writeFileSync(listFile(), JSON.stringify(list, null, 2), { mode: 0o600 });

/** Chromium's id of each loaded one, by ours; those that wouldn't load aren't here. */
const loaded = new Map<string, string>();

const load = async (s: Session, id: string) => {
  // Never file access: an extension reads the web pages it was approved for, not the disk.
  const e = await s.extensions.loadExtension(folder(id), { allowFileAccess: false });
  loaded.set(id, e.id);
};

/** Loads the approved ones as the profile starts. One that fails is left out and shown so. */
export async function loadExtensions(s: Session): Promise<void> {
  const on = kept().filter((e) => !e.off);
  if (!home.begin) {
    for (const e of on) await load(s, e.id).catch(() => undefined);
    return;
  }
  home.begin(s, on.map((e) => folder(e.id)));
  for (const e of on) loaded.set(e.id, folder(e.id));
}

/** What each may do is read from the copy that runs, not from what was written down when it was added. */
export const extensionList = (): Promise<BrowserExtensionInfo[]> =>
  Promise.all(
    kept().map(async ({ id, name, version, off }) => {
      const f = await facts(folder(id)).catch(() => null);
      const failed = !off && (!f || !loaded.has(id) || home.failed?.(folder(id)) === true);
      return { id, name, version, on: !off, failed, everySite: f?.everySite ?? false, sites: (f?.hosts ?? []).slice(0, SHOWN).map((h) => plain(h, 200)), more: Math.max(0, (f?.hosts.length ?? 0) - SHOWN) };
    }),
  );

/** Copies a folder's plain files. A link could lead outside the folder, so one is refused rather than followed. */
async function copyPlain(from: string, to: string): Promise<void> {
  let bytes = 0;
  let files = 0;
  const walk = async (dir: string, out: string) => {
    await mkdir(out, { recursive: true, mode: 0o700 });
    for (const name of await readdir(dir)) {
      if (name === ".git" || name === ".DS_Store") continue;
      const at = path.join(dir, name);
      const st = await lstat(at);
      if (st.isDirectory()) {
        await walk(at, path.join(out, name));
        continue;
      }
      if (!st.isFile()) throw new ToolError(t("extensionLink", { name: plain(name) }));
      bytes += st.size;
      files += 1;
      if (bytes > MAX_BYTES || files > MAX_FILES) throw new ToolError(t("extensionTooBig"));
      await copyFile(at, path.join(out, name));
    }
  };
  await walk(from, to);
}

async function facts(dir: string): Promise<ExtensionFacts> {
  const json = async (file: string) => JSON.parse((await readFile(path.join(dir, file), "utf8")).replace(/^\uFEFF/, "")) as Record<string, unknown>;
  const manifest = await json("manifest.json").catch(() => null);
  const locale = typeof manifest?.default_locale === "string" && /^[\w-]{2,12}$/.test(manifest.default_locale) ? manifest.default_locale : null;
  const words = locale ? await json(path.join("_locales", locale, "messages.json")).catch(() => ({})) : {};
  const read = readManifest(manifest, (k) => {
    const found = Object.entries(words).find(([name]) => name.toLowerCase() === k.toLowerCase())?.[1] as { message?: unknown } | undefined;
    return typeof found?.message === "string" ? found.message : undefined;
  }, home.has);
  if ("error" in read) throw new ToolError(read.error === "theme" ? t("extensionTheme") : read.error === "old" ? t("extensionOld") : t("extensionManifest"));
  return read;
}

/** The user adds one: the folder dialog, the copy, then the question with what it can do here and what it can't. */
export async function addExtension(s: Session): Promise<boolean> {
  const win = appWindow();
  const opts = { title: t("extensionPick"), message: t("extensionPick"), buttonLabel: t("extensionPickButton"), properties: ["openDirectory" as const] };
  const pick = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (pick.canceled || !pick.filePaths[0]) return false;
  const id = randomUUID();
  const staged = path.join(root(), `new-${id}`);
  try {
    await copyPlain(pick.filePaths[0], staged);
    const f = await facts(staged);
    const name = plain(f.name, 80);
    const detail = [
      f.everySite ? t("extensionEverySite") : f.hosts.length ? t("extensionSites", { sites: plain(f.hosts.slice(0, SHOWN).join(", "), 500), more: Math.max(0, f.hosts.length - SHOWN) }) : t("extensionNoSites"),
      f.hosts.length ? t("extensionSends") : "",
      f.missing.length ? t("extensionMissing", { list: plain(f.missing.join(", "), 400) }) : "",
      t("extensionCopy"),
      home.begin ? t("extensionReload") : "",
    ];
    if ((await askNative({ message: t("extensionTitle", { name }), detail: detail.filter(Boolean).join("\n\n"), buttons: [t("extensionAdd"), t("cancel")] })) !== 0) return false;
    await rename(staged, folder(id));
    try {
      await load(s, id);
    } catch (e) {
      await rm(folder(id), { recursive: true, force: true });
      throw new ToolError(t("extensionFailed", { name, error: plain(e instanceof Error ? e.message : String(e), 300) }));
    }
    save([...kept(), { id, name, version: f.version }]);
    return true;
  } finally {
    await rm(staged, { recursive: true, force: true }).catch(() => undefined);
  }
}

function unload(s: Session, id: string): void {
  const chromium = loaded.get(id);
  if (chromium) s.extensions.removeExtension(chromium);
  loaded.delete(id);
}

/** One that is off stays as it was approved, with what it had stored, and nothing of it runs. */
export async function switchExtension(s: Session, id: string, on: boolean): Promise<void> {
  const one = kept().find((e) => e.id === id);
  if (!one || on === !one.off) return;
  save(kept().map(({ off, ...e }) => ((e.id === id ? !on : off) ? { ...e, off: true } : e)));
  // One that can't be loaded says so in the list.
  if (on) await load(s, id).catch(() => undefined);
  else unload(s, id);
}

export async function removeExtension(s: Session, id: string): Promise<void> {
  if (!kept().some((e) => e.id === id)) return;
  unload(s, id);
  save(kept().filter((e) => e.id !== id));
  await rm(folder(id), { recursive: true, force: true });
  home.removed?.(folder(id));
}
