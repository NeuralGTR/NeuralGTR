/**
 * The desktop app's language (docs/product/i18n.md#choosing-the-language): the Language setting, else the system's
 * languages. Its menus, tray, dialogs and notifications follow it, and so do the app's pages: the window's
 * `neuralgtr://app` pages can't keep cookies (Electron leaves custom schemes without them), so the setting lives here,
 * in `<userData>/language.json`, and the main process adds it to every request it passes to the bundled server in the
 * `DESKTOP_LANGUAGE_HEADER` its proxy reads (web/src/lib/surface.ts). The page reads and saves it through the bridge
 * (web/src/lib/i18n/language-choice.ts). Main process only.
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { app, ipcMain } from "electron";

import { setCurrentLocale } from "@/lib/i18n/core";
import { isLocale } from "@/lib/i18n/locale";
import { DEFAULT_LOCALE, loadLocale, type Locale } from "@/messages";

import { systemLocale } from "./i18n.js";
import { isAppUrl } from "./policy.js";

let current: Locale = DEFAULT_LOCALE;
let chosen: Locale | null = null;

/** The language to show now; English until `followLanguage` has loaded the chosen one. */
export const appLocale = (): Locale => current;

/** The language the user picked in Settings, or null for Automatic. */
export const chosenLanguage = (): Locale | null => chosen;

const listeners: (() => void)[] = [];
/** Calls `fn` after the language changed, for what runs in a process of its own. */
export const onAppLocale = (fn: () => void): void => void listeners.push(fn);

const file = () => path.join(app.getPath("userData"), "language.json");

async function settle(choice: Locale | null): Promise<boolean> {
  chosen = choice;
  const want = choice ?? systemLocale(app.getPreferredSystemLanguages());
  // Loaded first, so no translator sees a language whose words aren't there yet.
  await loadLocale(want);
  const changed = want !== current;
  current = want;
  // Shared web code that builds words without naming a language (lib/i18n/core.ts) follows it too.
  setCurrentLocale(want);
  if (changed) for (const fn of listeners) fn();
  return changed;
}

/**
 * Reads the setting once the app is ready, then answers the page's calls for it: `language:current` (synchronous,
 * from the preload, so the page knows the choice as it loads) and `language:set`. `onChange` rebuilds what is
 * already on screen (the menu).
 */
export async function followLanguage(onChange: () => void): Promise<void> {
  let saved: unknown = null;
  try {
    saved = (JSON.parse(readFileSync(file(), "utf8")) as { language?: unknown }).language;
  } catch {
    // No setting yet: Automatic.
  }
  await settle(isLocale(saved) ? saved : null);
  ipcMain.on("language:current", (e) => {
    e.returnValue = isAppUrl(e.senderFrame?.url ?? "") ? chosen : null;
  });
  ipcMain.handle("language:set", async (e, a: unknown) => {
    if (!isAppUrl(e.senderFrame?.url ?? "")) throw new Error("Not allowed.");
    const next = a && typeof a === "object" ? (a as { language?: unknown }).language : undefined;
    if (next !== "auto" && !isLocale(next)) return { ok: false, error: "Invalid setting." };
    const language = next === "auto" ? null : next;
    try {
      writeFileSync(file(), JSON.stringify({ language }));
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    if (await settle(language)) onChange();
    return { ok: true, value: { language: language ?? "auto" } };
  });
}
