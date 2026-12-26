/**
 * Chats or Code sessions can't be written to disk (it is full, or the data folder can't be written), so they would be
 * gone after the app closes. Both are tried again until it works (web/src/lib/agent/host.ts,
 * web/src/lib/workspace/page/storage.ts); the user hears of it once, and again only if it had worked in between.
 */

import { dialog } from "electron";

import { appLocale } from "./app-locale.js";
import { appWindow, inTurn, plain } from "./code/browser-dialogs.js";
import { translator } from "./i18n.js";

const t = translator("desktop.host", appLocale);
const failing = new Set<"chats" | "sessions">();

export function tellUnsaved(what: "chats" | "sessions", error: string | null): void {
  if (error === null) return void failing.delete(what);
  const known = failing.size > 0;
  failing.add(what);
  if (known) return;
  console.error(`The ${what} can't be saved: ${error}`);
  void inTurn(async () => {
    // It works again by the time another question was answered.
    if (!failing.size) return;
    const box = { type: "warning" as const, message: t("unsavedTitle"), detail: t("unsavedDetail", { error: plain(error, 300) }) };
    const win = appWindow();
    await (win ? dialog.showMessageBox(win, box) : dialog.showMessageBox(box));
  }).catch(() => undefined);
}
