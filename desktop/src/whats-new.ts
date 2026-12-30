/**
 * What's new after an update (docs/product/desktop.md#whats-new-after-an-update), asked by the app's host
 * (app-host/main.ts): which version was seen last, and the notes of the releases since then. Which ones those are is worked out here, so the version before never leaves the computer.
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { app, ipcMain, net, type IpcMainInvokeEvent } from "./app-host/system.js";

import { parseWhatsNew, type WhatsNew } from "@/lib/desktop/whats-new";
import { newer } from "@/lib/semver";

import { isAppUrl } from "./policy.js";

/**
 * What's new after an update (docs/product/desktop.md#whats-new-after-an-update): which notes the dialog asks for, from
 * the version last seen (whats-new.json, written when the dialog closes) and the running one. `{ since }` asks for the
 * releases after it; `{ since: null }`, only the running version's: a copy with no record that was used before,
 * i.e. one updated from a version without the dialog. null: nothing to show, a fresh install
 * included.
 */
export function whatsNewSince(raw: unknown, usedBefore: boolean, running: string): { since: string | null } | null {
  const seen = (raw as { seen?: unknown } | null)?.seen;
  if (typeof seen === "string" && /^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(seen)) return newer(running, seen) ? { since: seen.replace(/-.*$/, "") } : null;
  return usedBefore ? { since: null } : null;
}

/** The feed's notes cut to what the dialog shows: the releases after `since`, or only the running version's when null. */
export function pickWhatsNew(notes: WhatsNew, since: string | null): WhatsNew | null {
  const releases = notes.releases.filter((r) => (since ? newer(r.version, since) : r.version === notes.version));
  return releases.length ? { version: notes.version, releases } : null;
}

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
