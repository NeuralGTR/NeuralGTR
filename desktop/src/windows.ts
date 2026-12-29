/**
 * Runs the app's windows (docs/product/desktop.md#windows): windows-machine.ts decides, this opens, focuses and saves
 * them, answers the pages' calls about them, and sends each menu command to the window it is for. A page is known by
 * the window that sent the call, never by what it says, and may name a session or another window by id only.
 */

import { randomUUID } from "node:crypto";

import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from "electron";

import { opensHere, type AppWindow, type WindowStart } from "@/lib/desktop/windows";

import { isAppUrl } from "./policy.js";
import { MAIN, MAX_WINDOWS, comingBack, holding, newRecord, parseTabs, transition, type WindowRecord, type Windows, type WindowsEvent } from "./windows-machine.js";

export interface WindowsDriver {
  /** Makes the window for a record, locked down like every other (main.ts), and loads its page. */
  create: (record: WindowRecord) => BrowserWindow;
  save: (s: Windows) => void;
  /** The page shows a dark or a light theme, which may not be the system's: the window buttons drawn over it follow. */
  look: (win: BrowserWindow, dark: boolean) => void;
}

interface Live {
  win: BrowserWindow;
  /** The page asked for its start (`windows:ready`) and listens; until then what is meant for it waits. */
  ready: boolean;
  commands: string[];
  sessions: string[];
}

let last: BrowserWindow | null = null;
/** The app window the user was in last; null when it is closed. */
export const lastWindow = (): BrowserWindow | null => (last && !last.isDestroyed() ? last : null);

const SESSION = /^[\w-]{1,64}$/;

export function appWindows(saved: Windows, driver: WindowsDriver) {
  // Nothing is open yet: the main window's record is kept for when it opens, the others as they come back.
  let state: Windows = { ...saved, windows: saved.windows.filter((w) => w.kind === "main").map((w) => ({ ...w, open: false })) };
  let back = comingBack(saved);
  const live = new Map<string, Live>();

  const list = (): AppWindow[] => state.windows.filter((w) => w.open).map((w) => ({ id: w.id, kind: w.kind, tabs: w.tabs ?? [], active: w.active }));

  const send = (ev: WindowsEvent) => {
    const before = state;
    state = transition(state, ev);
    if (state === before) return;
    if (ev.type !== "focused") driver.save(state);
    if (ev.type === "opened" || ev.type === "closed" || ev.type === "tabs") {
      const now = list();
      for (const l of live.values()) if (l.ready && !l.win.isDestroyed()) l.win.webContents.send("windows:changed", now);
    }
  };

  const place = (id: string, win: BrowserWindow) => send({ type: "placed", id, bounds: win.getNormalBounds(), maximized: win.isMaximized() });

  function open(record: WindowRecord): Live {
    const win = driver.create(record);
    const l: Live = { win, ready: false, commands: [], sessions: [] };
    live.set(record.id, l);
    send({ type: "opened", window: record });
    last = win;
    win.on("focus", () => {
      last = win;
      send({ type: "focused", id: record.id });
    });
    win.on("close", () => place(record.id, win));
    win.on("closed", () => {
      live.delete(record.id);
      send({ type: "closed", id: record.id });
    });
    // A page that loads again isn't listening until it says so.
    win.webContents.on("did-start-navigation", (d) => {
      if (d.isMainFrame && !d.isSameDocument) l.ready = false;
    });
    return l;
  }

  const front = ({ win }: Live) => {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };

  /** The main window, in front, opened if there is none. */
  const main = (): Live => {
    const there = live.get(MAIN);
    if (there) {
      front(there);
      return there;
    }
    return open(state.windows.find((w) => w.id === MAIN) ?? newRecord(MAIN, "main"));
  };

  const command = (l: Live, name: string) => (l.ready ? l.win.webContents.send("command", name) : void l.commands.push(name));
  const session = (l: Live, id: string) => (l.ready ? l.win.webContents.send("windows:open-session", id) : void l.sessions.push(id));

  const idOf = (e: IpcMainInvokeEvent): string => {
    const id = isAppUrl(e.senderFrame?.url ?? "") ? [...live].find(([, l]) => l.win.webContents === e.sender)?.[0] : undefined;
    if (!id) throw new Error("Not allowed.");
    return id;
  };

  /** Opens a Code window, with a session in it or empty. */
  function newCodeWindow(tab?: string): void {
    if (live.size >= MAX_WINDOWS) throw new Error("TOO_MANY");
    const from = BrowserWindow.getFocusedWindow();
    const at = from && !from.isMaximized() && !from.isFullScreen() ? from.getNormalBounds() : null;
    const bounds = at && { x: at.x + 28, y: at.y + 28, width: at.width, height: at.height };
    open({ ...newRecord(randomUUID()), bounds, tabs: tab ? [tab] : [], active: tab ?? null });
  }

  const calls: Record<string, (id: string, arg: Record<string, unknown>) => unknown> = {
    /** A page is up and listening: its window's tabs, and what was waiting for it. */
    "windows:ready": (id): WindowStart => {
      const l = live.get(id)!;
      const w = state.windows.find((x) => x.id === id)!;
      const start = { id, tabs: w.tabs, active: w.active, windows: list(), commands: l.commands, sessions: l.sessions };
      Object.assign(l, { ready: true, commands: [], sessions: [] });
      return start;
    },
    "windows:tabs": (id, a) => {
      const read = parseTabs(a.tabs, a.active);
      if (!read) throw new Error("Not a list of sessions.");
      send({ type: "tabs", id, ...read });
      return null;
    },
    /** Shows a session in a window of its own, or as a tab of another window ("main" too, opened if it's closed). */
    "windows:move": (id, a) => {
      if (typeof a.session !== "string" || !SESSION.test(a.session)) throw new Error("Not a session.");
      if (a.to === undefined) newCodeWindow(a.session);
      else {
        if (typeof a.to !== "string" || a.to === id || (a.to !== MAIN && !live.has(a.to))) throw new Error("That window is closed.");
        const to = a.to === MAIN ? main() : live.get(a.to)!;
        front(to);
        session(to, a.session);
      }
      return null;
    },
    /** Brings the window that has this session forward; false when none but the asking one does. */
    "windows:show": (id, a) => {
      const w = typeof a.session === "string" ? holding(state, a.session) : undefined;
      if (!w || w.id === id) return false;
      front(live.get(w.id)!);
      session(live.get(w.id)!, a.session as string);
      return true;
    },
    "windows:new": () => {
      newCodeWindow();
      return null;
    },
    /** Something only the main window has (Settings, chats), asked for in a Code window. */
    "windows:main": (_id, a) => {
      const name = a.command;
      if (name !== undefined && (typeof name !== "string" || !/^[a-z-]{1,32}$/.test(name))) throw new Error("Not a command.");
      const l = main();
      if (name) command(l, name);
      return null;
    },
    "windows:look": (id, a) => {
      if (typeof a.dark !== "boolean") throw new Error("Not a look.");
      driver.look(live.get(id)!.win, a.dark);
      return null;
    },
    "windows:close": (id) => {
      live.get(id)!.win.close();
      return null;
    },
  };
  for (const [channel, fn] of Object.entries(calls))
    ipcMain.handle(channel, (e, a: unknown) => {
      const id = idOf(e);
      try {
        return { ok: true, value: fn(id, (a && typeof a === "object" ? a : {}) as Record<string, unknown>) };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    });

  return {
    /** At a start, or when the app is asked for with no window open: the windows that were open, or closed last. */
    restore(): void {
      if (live.size) return;
      const records = back.length ? back : comingBack(state);
      back = [];
      for (const r of records.length ? records : [newRecord(MAIN, "main")]) open(r);
    },
    /** The app is asked for (its icon, a second launch, the tray): the window used last, or `restore`. */
    show(): void {
      const last = state.windows.findLast((w) => w.open);
      if (last) front(live.get(last.id)!);
      else this.restore();
    },
    showMain: (): void => void main(),
    /** A notification about a session was clicked: the window that has it as a tab, else the main one. */
    showSession(id: string): void {
      const w = holding(state, id);
      const l = w ? live.get(w.id)! : main();
      front(l);
      session(l, id);
    },
    /** A menu command: to the window in front, or, when that one has no such thing, to the main window. */
    command(name: string): void {
      const focused = BrowserWindow.getFocusedWindow();
      const here = [...live].find(([, l]) => l.win === focused);
      if (here && opensHere(here[0] === MAIN ? "main" : "code", name)) command(here[1], name);
      else if (name !== "close-tab") command(main(), name);
    },
    newWindow(): void {
      if (live.size < MAX_WINDOWS) newCodeWindow();
    },
    quit: (): void => send({ type: "quit" }),
  };
}

export type AppWindows = ReturnType<typeof appWindows>;
