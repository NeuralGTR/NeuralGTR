/**
 * The keys the user gave the app's shortcuts (web/src/lib/shortcuts.ts, docs/product/web.md#keyboard-shortcuts), for the
 * menu bar: the page handles the keys and tells the main process which they are, so a menu item shows (and, on a Mac,
 * answers to) the user's keys and not the default ones. Held in memory: each window sends them as it loads.
 */

import { ipcMain } from "electron";

import { keysFor, parseOwnKeys, type OwnKeys, type ShortcutId } from "@/lib/shortcuts";

import { isAppUrl } from "./policy.js";

const platform = { mac: process.platform === "darwin", desktop: true };
let own: OwnKeys = {};

const NAMES: Record<string, string> = {
  mod: "CmdOrCtrl",
  ctrl: "Control",
  alt: "Alt",
  shift: "Shift",
  escape: "Esc",
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  pageup: "PageUp",
  pagedown: "PageDown",
  "+": "Plus",
};

/** An action's keys as Electron writes them; undefined when it has none. */
export function accelerator(id: ShortcutId): string | undefined {
  const combo = keysFor(id, own, platform);
  if (!combo) return undefined;
  const parts = combo.endsWith("++") ? [...combo.slice(0, -2).split("+"), "+"] : combo.split("+");
  return parts.map((p) => NAMES[p] ?? (p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1))).join("+");
}

/** The page's call; `changed` rebuilds the menu. What it sends is read as the page reads its own storage: keys that can't be used are dropped. */
export function installShortcuts(changed: () => void): void {
  ipcMain.handle("shortcuts:set", (e, a: unknown) => {
    if (!isAppUrl(e.senderFrame?.url ?? "")) throw new Error("Not allowed.");
    const next = parseOwnKeys(JSON.stringify(a ?? {}), platform);
    if (JSON.stringify(next) !== JSON.stringify(own)) {
      own = next;
      changed();
    }
    return { ok: true, value: null };
  });
}
