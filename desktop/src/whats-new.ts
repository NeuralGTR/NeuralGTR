/**
 * What's new after an update (docs/product/desktop.md#whats-new-after-an-update), for the Electron app (updates.ts) and the
 * native app's host (app-host/main.ts): which version was seen last, and the notes of the releases since then. Which ones
 * those are is worked out here, so the version before never leaves the computer.
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { app, ipcMain, net, type IpcMainInvokeEvent } from "electron";

import { parseWhatsNew, type WhatsNew } from "@/lib/desktop/whats-new";

import { isAppUrl } from "./policy.js";
import { pickWhatsNew, whatsNewSince } from "./update-machine.js";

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

/** The notes to show once after an update, or null: nothing new, no feed, or it didn't answer (asked again next launch). */
async function whatsNew(url: string | null, usedBefore: boolean): Promise<WhatsNew | null> {
  const ask = whatsNewSince(readSeen(), usedBefore, app.getVersion());
  if (!ask || !url) return null;
  try {
    const res = await net.fetch(url, { signal: AbortSignal.timeout(15_000) });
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

/**
 * Answers the window's two calls. `url`: the feed's notes for this version, null without a feed. `usedBefore`: this copy ran
 * before it kept which version was seen; any other one without a record is a fresh install, which records its version at
 * once, so its first update shows what changed.
 */
export function installWhatsNew(url: string | null, usedBefore: boolean): void {
  if (readSeen() === null && !usedBefore) writeSeen();
  const own = (e: IpcMainInvokeEvent) => {
    if (!isAppUrl(e.senderFrame?.url ?? "")) throw new Error("Only NeuralGTR's own page can do this.");
  };
  ipcMain.handle("updates:whats-new", async (e: IpcMainInvokeEvent) => {
    own(e);
    return { ok: true, value: await whatsNew(url, usedBefore) };
  });
  ipcMain.handle("updates:whats-new-seen", (e: IpcMainInvokeEvent) => {
    own(e);
    writeSeen();
    return { ok: true, value: null };
  });
}
