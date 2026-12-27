/**
 * The Electron app's side of handing its data to the native app (docs/product/desktop-core.md#from-the-electron-app). It starts
 * with the user's yes in a native dialog of the main process and nothing else, only reads, and has nothing secret in it: a
 * provider or server with a key is only named.
 *
 * On macOS the copy goes into a file that waits for the native app (copy-file.ts), elsewhere through a way in that is open for
 * a few minutes (door.ts).
 *
 * The window reads its own storage (web/src/lib/handover/read.ts) and gives it here item by item, only while a handover the
 * user agreed to is going on.
 */

import { homedir } from "node:os";

import { BrowserWindow, app, dialog, ipcMain, shell, type IpcMainInvokeEvent, type WebContents } from "electron";

import { ITEM_KINDS, WHYS, type ItemKind } from "@/lib/handover/items";

import { appLocale } from "../app-locale.js";
import { translator } from "../i18n.js";
import { moving, newApp, newAppHere } from "../new-app.js";
import { isAppUrl } from "../policy.js";

import { KEEP_MS, byFile, deleteCopy, hasRoom, sweepCopies, waitingCopy, writeCopy } from "./copy-file.js";
import { OPEN_MS, doorFolder, openDoor, sweepDoor } from "./door.js";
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
  planned: (items: number, chats?: number) => void;
}

const isMissed = (v: unknown): v is Missed => {
  const m = v as Partial<Missed> | null;
  return !!m && (ITEM_KINDS as readonly unknown[]).includes(m.kind) && (WHYS as readonly unknown[]).includes(m.why) && (m.name === undefined || typeof m.name === "string");
};

/**
 * `again`: what the user signs in to or types a key for in the other app, by name only. `updating`: whether an update of this
 * app may be about to be put in place; `hold`: no check may start while a copy is made; `moved`: the user's data was given.
 */
export function installHandover(again: () => Promise<Again[]>, updates: { updating: () => boolean; hold: (on: boolean) => void; moved: () => void }): void {
  const data = app.getPath("userData");
  sweepDoor(doorFolder(homedir()));
  let state: GiveState = { status: "idle" };
  let stop = new AbortController();
  let reading: Reading | null = null;
  /** One after the other: one that was stopped may still have to clear away what it wrote. */
  let last: Promise<void> = Promise.resolve();

  /** Nothing is offered before there is an app to move to. */
  const shown = (): GiveState => (state.status === "idle" && !newApp() && !newAppHere() ? { status: "off" } : state);
  /** On a Mac an update is put where the new app may be by then. */
  const inTheWay = () => byFile() && updates.updating();

  const move = (e: GiveEvent): boolean => {
    const next = giveNext(state, e);
    if (next === state) return false;
    state = next;
    for (const w of BrowserWindow.getAllWindows()) if (isAppUrl(w.webContents.getURL())) w.webContents.send("give:changed", shown());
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

  /** What is in the file says it, as the native app deletes a copy it added. */
  const look = () => {
    if (!byFile() || state.status === "asking" || state.status === "giving") return;
    sweepCopies(data, true);
    const copy = waitingCopy(data);
    move(copy ? { type: "kept", until: copy.at + KEEP_MS } : { type: "gone" });
  };
  look();
  if (byFile()) setInterval(look, 60 * 60_000).unref();

  handle("give:state", () => {
    look();
    return shown();
  });
  handle("give:delete", () => {
    if (!byFile() || state.status !== "kept") return;
    deleteCopy(data);
    look();
  });
  handle("give:stop", () => {
    if (move({ type: "stopped" })) stop.abort();
  });
  handle("give:start", async (e) => {
    if (shown().status === "off") return;
    const to = newApp();
    // Pressed again it goes on: this app doesn't see everywhere the new one can be.
    if (!byFile() && to && state.status !== "install" && !newAppHere() && move({ type: "install" })) return void shell.openExternal(to.url);
    if (!move({ type: "asked" })) return;
    let yes = false;
    try {
      if (inTheWay()) return void move({ type: "failed", why: "updating" });
      if (byFile() && !hasRoom(data)) return void move({ type: "failed", why: "full" });
      yes = await agreed(BrowserWindow.fromWebContents(e.sender));
      if (yes && inTheWay()) {
        yes = false;
        return void move({ type: "failed", why: "updating" });
      }
      if (yes) updates.hold(true);
    } finally {
      move({ type: "answered", yes, until: byFile() ? undefined : Date.now() + OPEN_MS });
      // One from before is still there.
      if (!yes) look();
    }
    if (!yes) return;
    const own = (stop = new AbortController());
    last = last.then(() => run(e.sender, own));
  });
  handle("give:plan", (e, a) => {
    if (typeof a.items === "number" && Number.isSafeInteger(a.items) && a.items >= 0) mine(e)?.planned(a.items, Number.isSafeInteger(a.chats) && (a.chats as number) >= 0 ? (a.chats as number) : undefined);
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
    const detail = byFile() ? [say("detailFile"), say("afterFile")] : [say("detail"), say("after")];
    // Without a release to move to, the updates go on.
    const o = { type: "question" as const, message: say("message"), detail: detail.slice(0, newApp() ? 2 : 1).join("\n\n"), buttons: [say("copy"), say("cancel")], defaultId: 1, cancelId: 1, noLink: true };
    return (over ? await dialog.showMessageBox(over, o) : await dialog.showMessageBox(o)).response === 0;
  }

  /** All of it was given: from here on the new app is the one that gets updates. */
  const gave = () => {
    moving();
    updates.moved();
  };

  async function run(page: WebContents, own: AbortController): Promise<void> {
    const { signal } = own;
    // One that was stopped says nothing about the next.
    const mineIs = (e: GiveEvent) => own === stop && !signal.aborted && move(e);
    try {
      if (signal.aborted) return;
      if (byFile()) {
        // The one from before is out of date now, and its room is needed.
        deleteCopy(data);
        const source = await everything(page, signal);
        const made = await writeCopy(data, source, signal, (items) => mineIs({ type: "moved", items, of: source.count }));
        // Stopped at the very end: what was stopped isn't kept.
        if (!mineIs({ type: "kept", until: made.at + KEEP_MS })) return deleteCopy(data, made.id);
        gave();
        const to = newApp();
        if (to) void shell.openExternal(to.url);
        return;
      }
      const door = await openDoor(doorFolder(homedir()));
      signal.addEventListener("abort", door.close);
      // Stopped while it was being opened.
      if (signal.aborted) door.close();
      const { socket, lines } = await door.opened;
      mineIs({ type: "entered" });
      const source = await everything(page, signal);
      await give(socket, lines, source, signal, (items) => mineIs({ type: "moved", items, of: source.count }));
      if (mineIs({ type: "finished" })) gave();
    } catch (e) {
      const why = e instanceof HandoverError ? e.why : "other";
      if (why === "other") console.error("The handover failed:", e);
      mineIs({ type: "failed", why });
    } finally {
      reading?.feed.end(new HandoverError("cut"));
      reading = null;
      // Another one may be next.
      if (own === stop) updates.hold(false);
    }
  }

  /** The window's items as it reads them, then the files. */
  async function everything(page: WebContents, signal: AbortSignal): Promise<Source> {
    const files = await filesData(data);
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
    const planned = new Promise<{ items: number; chats?: number }>((resolve, reject) => {
      noPlan = reject;
      reading = { page, feed: f, missed: files.missed, planned: (items, chats) => resolve({ items, chats }) };
      slow = setTimeout(() => reject(new HandoverError("other")), PLAN_MS);
    }).finally(() => clearTimeout(slow));
    page.send("give:read", null);
    const { items, chats } = await planned;
    return {
      count: items + files.count,
      chats,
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
