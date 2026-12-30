/**
 * Chats or Code sessions can't be written to disk (it is full, or the data folder can't be written), so they would be
 * gone after the app closes. Both are tried again until it works (web/src/lib/agent/host.ts,
 * web/src/lib/workspace/page/storage.ts); the user hears of it once, and again only if it had worked in between.
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { app, dialog } from "./app-host/system.js";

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
  // It works again by the time another question was answered.
  warn(() => (failing.size ? { message: t("unsavedTitle"), detail: t("unsavedDetail", { error: plain(error, 300) }) } : null));
}

function warn(what: () => { message: string; detail: string } | null): void {
  void inTurn(async () => {
    const words = what();
    if (!words) return;
    const box = { type: "warning" as const, ...words };
    const win = appWindow();
    await (win ? dialog.showMessageBox(win, box) : dialog.showMessageBox(box));
  }).catch(() => undefined);
}

/** Which ones the user was told of, by kind: they stay unreadable at every start. */
const toldFile = () => path.join(app.getPath("userData"), "told-unread.json");
function told(): string[] {
  try {
    const list: unknown = JSON.parse(readFileSync(toldFile(), "utf8"));
    return Array.isArray(list) ? list.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Code sessions or automations that can't be read (web/src/lib/agent/shapes.ts): said once for each, and where they still are. */
export function tellUnread(what: "sessions" | "automations", ids: string[], where: string): void {
  const before = told();
  const fresh = ids.filter((id) => !before.includes(`${what}/${id}`));
  if (!fresh.length) return;
  try {
    writeFileSync(toldFile(), JSON.stringify([...before, ...fresh.map((id) => `${what}/${id}`)]), { mode: 0o600 });
  } catch {
    // Then it is said again at the next start.
  }
  warn(() => ({ message: what === "sessions" ? t("unreadSessions", { count: fresh.length }) : t("unreadAutomations", { count: fresh.length }), detail: t("unreadDetail", { where }) }));
}
