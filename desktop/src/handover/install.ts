/**
 * The Electron app's side of handing its data to the native app (docs/product/desktop-core.md#from-the-electron-app). Off
 * without `NEURALGTR_HANDOVER=1`: then none of its calls exist. It starts with the user's yes in a native dialog of the main
 * process and nothing else, only reads, and has nothing secret in it: a provider or server with a key is only named.
 *
 * The window reads its own storage (web/src/lib/handover/read.ts) and gives it here item by item, only while a handover the
 * user agreed to is going on.
 */

import { homedir } from "node:os";

import { BrowserWindow, app, dialog, ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";

import { ITEM_KINDS, WHYS, type ItemKind } from "@/lib/handover/items";

import { appLocale } from "../app-locale.js";
import { translator } from "../i18n.js";
import { isAppUrl } from "../policy.js";

import { OPEN_MS, doorFolder, handoverOn, openDoor, sweepDoor } from "./door.js";
import { feed, type Feed } from "./feed.js";
import { filesData } from "./files-data.js";
import { HandoverError, type Again, type Missed, type Source } from "./format.js";
import { giveNext, type GiveEvent, type GiveState } from "./give-machine.js";
import { give } from "./give.js";

const say = translator("desktop.giveOver", appLocale);
/** The window has this long to say what it has: one that hangs mustn't keep the door's other end waiting. */
const PLAN_MS = 30_000;

/** What the window is reading now. */
interface Reading {
  page: WebContents;
  feed: Feed;
  missed: Missed[];
  planned: (items: number) => void;
}

const isMissed = (v: unknown): v is Missed => {
  const m = v as Partial<Missed> | null;
  return !!m && (ITEM_KINDS as readonly unknown[]).includes(m.kind) && (WHYS as readonly unknown[]).includes(m.why) && (m.name === undefined || typeof m.name === "string");
};

/** `again`: what the user signs in to or types a key for in the other app, by name only. */
export function installHandover(again: () => Promise<Again[]>, on = handoverOn()): void {
  sweepDoor(doorFolder(homedir()));
  if (!on) return;
  let state: GiveState = { status: "idle" };
  let stop = new AbortController();
  let reading: Reading | null = null;

  const move = (e: GiveEvent): boolean => {
    const next = giveNext(state, e);
    if (next === state) return false;
    state = next;
    for (const w of BrowserWindow.getAllWindows()) if (isAppUrl(w.webContents.getURL())) w.webContents.send("give:changed", state);
    return true;
  };

  const handle = (channel: string, fn: (e: IpcMainInvokeEvent, arg: Record<string, unknown>) => unknown) =>
    ipcMain.handle(channel, async (e, arg: unknown) => {
      try {
        if (!isAppUrl(e.senderFrame?.url ?? "")) throw new Error("Not allowed.");
        return { ok: true, value: (await fn(e, (arg && typeof arg === "object" ? arg : {}) as Record<string, unknown>)) ?? null };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    });
  /** From the window that was asked to read, while it is wanted. */
  const mine = (e: IpcMainInvokeEvent): Reading | null => (reading?.page === e.sender && e.senderFrame === e.sender.mainFrame ? reading : null);

  handle("give:state", () => state);
  handle("give:stop", () => {
    if (move({ type: "stopped" })) stop.abort();
  });
  handle("give:start", async (e) => {
    if (!move({ type: "asked" })) return;
    let yes = false;
    try {
      yes = await agreed(BrowserWindow.fromWebContents(e.sender));
    } finally {
      move({ type: "answered", yes, until: Date.now() + OPEN_MS });
    }
    if (yes) void run(e.sender);
  });
  handle("give:plan", (e, a) => {
    if (typeof a.items === "number" && Number.isSafeInteger(a.items) && a.items >= 0) mine(e)?.planned(a.items);
  });
  /** Answers when the next one is wanted; false when nothing more is. */
  handle("give:item", (e, a) => {
    const r = mine(e);
    if (!r) return false;
    if (!(ITEM_KINDS as readonly unknown[]).includes(a.kind) || typeof a.id !== "string" || typeof a.json !== "string") throw new Error("Not an item.");
    const bytes = Buffer.from(a.json);
    return r.feed.push({ kind: a.kind as ItemKind, id: a.id, name: typeof a.name === "string" ? a.name : undefined, bytes: () => [bytes] });
  });
  handle("give:read", (e, a) => {
    const r = mine(e);
    if (!r) return;
    if (Array.isArray(a.missed)) r.missed.push(...a.missed.filter(isMissed).slice(0, 5000));
    r.feed.end(a.failed === true ? new HandoverError("other") : undefined);
  });

  async function agreed(over: BrowserWindow | null): Promise<boolean> {
    const o = { type: "question" as const, message: say("message"), detail: say("detail"), buttons: [say("copy"), say("cancel")], defaultId: 1, cancelId: 1, noLink: true };
    return (over ? await dialog.showMessageBox(over, o) : await dialog.showMessageBox(o)).response === 0;
  }

  async function run(page: WebContents): Promise<void> {
    const own = (stop = new AbortController());
    const { signal } = own;
    // One that was stopped says nothing about the next.
    const mineIs = (e: GiveEvent) => own === stop && !signal.aborted && move(e);
    try {
      const door = await openDoor(doorFolder(homedir()));
      signal.addEventListener("abort", door.close);
      const { socket, lines } = await door.opened;
      mineIs({ type: "entered" });
      const source = await everything(page, signal);
      await give(socket, lines, source, signal, (items) => mineIs({ type: "moved", items, of: source.count }));
      mineIs({ type: "finished" });
    } catch (e) {
      const why = e instanceof HandoverError ? e.why : "other";
      if (why === "other") console.error("The handover failed:", e);
      mineIs({ type: "failed", why });
    } finally {
      if (own === stop) {
        reading?.feed.end(new HandoverError("cut"));
        reading = null;
      }
    }
  }

  /** The window's items as it reads them, then the files. */
  async function everything(page: WebContents, signal: AbortSignal): Promise<Source> {
    const files = await filesData(app.getPath("userData"));
    const typed = await again();
    if (signal.aborted || page.isDestroyed()) throw new HandoverError("cut");
    const f = feed();
    let noPlan: (e: Error) => void = () => undefined;
    const gone = () => {
      const cut = new HandoverError("cut");
      f.end(cut);
      noPlan(cut);
    };
    // A page that loads again has forgotten what it was reading.
    const left = (e: { isMainFrame: boolean; isSameDocument: boolean }) => e.isMainFrame && !e.isSameDocument && gone();
    page.on("destroyed", gone).on("render-process-gone", gone).on("did-start-navigation", left);
    signal.addEventListener("abort", gone);
    let slow: NodeJS.Timeout | undefined;
    const planned = new Promise<number>((resolve, reject) => {
      noPlan = reject;
      reading = { page, feed: f, missed: files.missed, planned: resolve };
      slow = setTimeout(() => reject(new HandoverError("other")), PLAN_MS);
    }).finally(() => clearTimeout(slow));
    page.send("give:read", null);
    const count = (await planned) + files.count;
    return {
      count,
      missed: files.missed,
      again: [...typed, ...files.again],
      items: (async function* () {
        try {
          yield* f.items;
        } finally {
          if (!page.isDestroyed()) page.off("destroyed", gone).off("render-process-gone", gone).off("did-start-navigation", left);
        }
        yield* files.items;
      })(),
    };
  }
}
