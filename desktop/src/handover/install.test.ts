import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { EventEmitter, once } from "node:events";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A stand-in for Electron with what the handover uses of it; the door, the files and the lines are the real ones. */
const made = vi.hoisted(() => ({ home: "", data: "", handlers: new Map<string, (e: unknown, a: unknown) => Promise<{ ok: boolean; value?: unknown; error?: string }>>(), dialogs: [] as { buttons: string[]; defaultId: number; cancelId: number; detail: string }[], answer: () => Promise.resolve(1), sent: [] as [string, unknown][], free: null as number | null, opened: [] as string[], updating: false, moved: 0, windows: [] as { webContents: unknown }[] }));
vi.mock("node:os", async (real) => ({ ...(await real<typeof os>()), homedir: () => made.home }));
vi.mock("electron", () => ({
  app: { getPath: () => made.data, getVersion: () => "0.7.0", getPreferredSystemLanguages: () => ["en"], isPackaged: true },
  ipcMain: { handle: (c: string, fn: never) => made.handlers.set(c, fn) },
  dialog: { showMessageBox: async (...a: unknown[]) => (made.dialogs.push(a.at(-1) as never), { response: await made.answer() }) },
  shell: { openExternal: async (url: string) => void made.opened.push(url) },
  BrowserWindow: { fromWebContents: () => made.windows[0], getAllWindows: () => made.windows },
}));

/** Its tool for the backup is a Mac's, and has its own test (copy-file.test.ts). */
vi.mock("../start.js", async (real) => ({ ...(await real<object>()), execFile: Object.assign(() => undefined, { [promisify.custom]: async () => ({ stdout: "", stderr: "" }) }) }));
/** How much is free on the disk, when the test says so. */
vi.mock("node:fs", async (real) => {
  const fs = await real<typeof import("node:fs")>();
  return { ...fs, statfsSync: (at: string) => (made.free === null ? fs.statfsSync(at) : { bavail: made.free, bsize: 1 }) };
});

const { installHandover } = await import("./install");
const { KEEP_MS, copyFolder, waitingCopy } = await import("./copy-file");
const { doorFolder } = await import("./door");
const { take } = await import("./take");
const { staged } = await import("./staging");

class Page extends EventEmitter {
  mainFrame = { url: "neuralgtr://app/app" };
  isDestroyed = () => false;
  getURL = () => this.mainFrame.url;
  send = (channel: string, data: unknown) => void (made.sent.push([channel, data]), this.emit(`sent:${channel}`));
}
let base: string, to: string, page: Page;
const call = (channel: string, arg?: unknown, from = page, frame = from.mainFrame) => made.handlers.get(channel)!({ sender: from, senderFrame: frame }, arg);
const state = async () => ((await call("give:state")).value as { status: string; why?: string }).status;
const never = new AbortController().signal;
const updates = { updating: () => made.updating, moved: () => void made.moved++ };
const PAGE = "https://github.com/NeuralGTR/NeuralGTR/releases/tag/v0.8.0";
/** What the update feed said (updates.test.ts). */
const released = () => {
  mkdirSync(made.data, { recursive: true });
  writeFileSync(path.join(made.data, "new-app.json"), JSON.stringify({ of: "0.7.0", app: { version: "0.8.0", url: PAGE }, moved: false }));
};
const nativeHere = () => mkdirSync(path.join(base, "NeuralGTR Native"));
const hasMoved = () => (JSON.parse(readFileSync(path.join(made.data, "new-app.json"), "utf8")) as { moved: boolean }).moved;
const doorIsOpen = () => existsSync(path.join(doorFolder(made.home), "door.json"));

beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "ngtr-hi-"));
  [made.home, made.data, to] = ["home", "electron", "native"].map((n) => path.join(base, n));
  made.handlers.clear();
  Object.assign(made, { dialogs: [], sent: [], opened: [], updating: false, moved: 0, answer: () => Promise.resolve(1) });
  made.free = null;
  page = new Page();
  made.windows = [{ webContents: page }];
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const real = Object.getOwnPropertyDescriptor(process, "platform")!;
const system = (is: NodeJS.Platform) => void Object.defineProperty(process, "platform", { ...real, value: is });
afterEach(() => void Object.defineProperty(process, "platform", real));

describe("the Electron app's side", () => {
  beforeEach(() => {
    // A Mac's copy goes into a file, below.
    if (process.platform === "darwin") system("linux");
    nativeHere();
    installHandover(async () => [{ what: "provider", name: "OpenAI" }], updates);
  });

  it("offers nothing while there is no new app, neither released nor on this computer", async () => {
    rmSync(path.join(base, "NeuralGTR Native"), { recursive: true });
    made.answer = () => Promise.resolve(0);
    await call("give:start");
    expect([await state(), made.dialogs, made.opened, doorIsOpen()]).toEqual(["off", [], [], false]);
    released();
    expect(await state()).toBe("idle");
  });

  it("opens the page to download the new app when it isn't here yet, and asks when it is pressed again", async () => {
    rmSync(path.join(base, "NeuralGTR Native"), { recursive: true });
    released();
    await call("give:start");
    expect([await state(), made.opened, made.dialogs, hasMoved()]).toEqual(["install", [PAGE], [], false]);
    // Also where this app can't see the other.
    await call("give:start");
    expect(made.dialogs[0].detail).toContain("gets no more updates");
    expect([made.opened, hasMoved(), made.moved]).toEqual([[PAGE], false, 0]);
    nativeHere();
    made.answer = () => Promise.resolve(0);
    await call("give:start");
    await vi.waitFor(() => expect(doorIsOpen()).toBe(true));
    expect([made.opened, hasMoved(), made.moved]).toEqual([[PAGE], true, 1]);
    await call("give:stop");
  });

  it("does nothing by itself: no question, no way in, nothing read", async () => {
    expect(await state()).toBe("idle");
    expect([made.dialogs, made.sent, existsSync(doorFolder(made.home))]).toEqual([[], [], false]);
  });

  it("opens nothing without a yes, and Enter and Esc both mean no", async () => {
    await call("give:start");
    expect(made.dialogs).toHaveLength(1);
    expect(made.dialogs[0]).toMatchObject({ defaultId: 1, cancelId: 1 });
    expect(await state()).toBe("idle");
    expect(doorIsOpen()).toBe(false);
  });

  it("asks once at a time, however often a page calls", async () => {
    let answer: (n: number) => void = () => undefined;
    made.answer = () => new Promise((r) => (answer = r));
    const asked = call("give:start");
    await Promise.all([call("give:start"), call("give:start")]);
    expect(made.dialogs).toHaveLength(1);
    answer(1);
    await asked;
    expect(await state()).toBe("idle");
  });

  it("answers no page but the app's own", async () => {
    made.answer = () => Promise.resolve(0);
    for (const url of ["https://evil.example/", "neuralgtr://other/", "about:blank", ""]) {
      const other = new Page();
      other.mainFrame.url = url;
      for (const c of made.handlers.keys()) expect(await call(c, {}, other)).toEqual({ ok: false, error: "Not allowed." });
    }
    expect(made.dialogs).toEqual([]);
  });

  it("takes no item before the yes, nor from another window", async () => {
    const item = { kind: "chats", id: "a", json: "{}" };
    expect(await call("give:item", item)).toEqual({ ok: true, value: false });
    made.answer = () => Promise.resolve(0);
    await call("give:start");
    await vi.waitFor(() => expect(doorIsOpen()).toBe(true));
    const taking = take(doorFolder(made.home), to, never, () => undefined);
    await once(page, "sent:give:read");
    expect(await call("give:item", item, new Page())).toEqual({ ok: true, value: false });
    // A frame inside the window isn't the window.
    expect(await call("give:item", item, page, { url: page.mainFrame.url })).toEqual({ ok: true, value: false });
    await call("give:plan", { items: 1 });
    expect(await call("give:item", { kind: "chats", id: "a", name: "A", json: '{"id":"a"}' })).toEqual({ ok: true, value: true });
    await call("give:read", { missed: [{ kind: "chats", name: "Ours", why: "shared" }, { kind: "nonsense" }] });
    await taking;
    expect(staged(to)).toEqual({ items: [{ kind: "chats", id: "a", file: "0" }], missed: [{ kind: "chats", id: "-", name: "Ours", why: "shared" }], again: [{ what: "provider", name: "OpenAI" }] });
    await vi.waitFor(async () => expect(await state()).toBe("done"));
    expect(readdirSync(doorFolder(made.home))).toEqual([]);
  });

  it("closes the door when the user stops it, and can be asked again", async () => {
    made.answer = () => Promise.resolve(0);
    await call("give:start");
    await vi.waitFor(() => expect(doorIsOpen()).toBe(true));
    await call("give:stop");
    await vi.waitFor(() => expect(doorIsOpen()).toBe(false));
    expect(await state()).toBe("idle");
    await call("give:start");
    await vi.waitFor(() => expect(doorIsOpen()).toBe(true));
    await call("give:stop");
  });

  it("ends when the window that reads is loaded again, and leaves nothing over there", async () => {
    made.answer = () => Promise.resolve(0);
    await call("give:start");
    await vi.waitFor(() => expect(doorIsOpen()).toBe(true));
    const taking = take(doorFolder(made.home), to, never, () => undefined).catch((e: { why: string }) => e.why);
    await once(page, "sent:give:read");
    await call("give:plan", { items: 5 });
    await call("give:item", { kind: "chats", id: "a", json: "{}" });
    page.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
    expect(await taking).toBe("cut");
    expect(staged(to)).toBeNull();
    expect(await state()).toBe("failed");
  });
});

describe.skipIf(process.platform === "win32")("on a Mac, the copy in a file", () => {
  const start = () => {
    made.handlers.clear();
    installHandover(async () => [], updates);
  };
  const file = () => path.join(copyFolder(made.data), "copy");
  /** The window's part, after the yes. */
  const gives = async () => {
    made.answer = () => Promise.resolve(0);
    const wanted = once(page, "sent:give:read");
    await call("give:start");
    await wanted;
    await call("give:plan", { items: 1, chats: 1 });
    await call("give:item", { kind: "chats", id: "a", json: '{"id":"a"}' });
  };
  const copied = async () => {
    await gives();
    await call("give:read", { missed: [] });
    await vi.waitFor(async () => expect(await state()).toBe("kept"));
  };
  beforeEach(() => {
    system("darwin");
    mkdirSync(made.data);
    nativeHere();
    start();
  });

  it("opens the page to download the new app once the copy is there, and ends the updates at the yes", async () => {
    released();
    await call("give:start");
    expect([made.opened, hasMoved()]).toEqual([[], false]);
    expect(made.dialogs[0].detail).toContain("gets no more updates");
    await gives();
    expect([made.opened, hasMoved(), made.moved]).toEqual([[], true, 1]);
    await call("give:read", { missed: [] });
    await vi.waitFor(async () => expect(await state()).toBe("kept"));
    expect(made.opened).toEqual([PAGE]);
  });

  it("waits for an update of this app, also for one that began while the question was open", async () => {
    released();
    made.updating = true;
    await call("give:start");
    expect([(await call("give:state")).value, made.dialogs]).toEqual([{ status: "failed", why: "updating" }, []]);
    made.updating = false;
    made.answer = async () => ((made.updating = true), 0);
    await call("give:start");
    expect([(await call("give:state")).value, made.dialogs.length, hasMoved()]).toEqual([{ status: "failed", why: "updating" }, 1, false]);
    expect([existsSync(copyFolder(made.data)), made.sent.filter(([c]) => c === "give:read")]).toEqual([false, []]);
  });

  it("is written only after the yes, whose question says what becomes of it, and opens no way in", async () => {
    await call("give:start");
    expect([await state(), readdirSync(made.data)]).toEqual(["idle", []]);
    for (const said of ["These are copied", "These aren't", "private file", "After 7 days", "stays on this Mac"]) expect(made.dialogs[0].detail).toContain(said);
    await copied();
    const copy = waitingCopy(made.data)!;
    expect((await call("give:state")).value).toEqual({ status: "kept", until: copy.at + KEEP_MS });
    expect([copy.chats, existsSync(doorFolder(made.home))]).toEqual([1, false]);
    // Also after the app was closed.
    start();
    expect(await state()).toBe("kept");
  });

  it("goes when the user deletes it, and is no longer said to wait once it is gone", async () => {
    await copied();
    await call("give:delete");
    expect([await state(), existsSync(copyFolder(made.data))]).toEqual(["idle", false]);
    await copied();
    rmSync(file());
    expect(await state()).toBe("idle");
    await copied();
    utimesSync(file(), new Date(0), new Date(0));
    expect([await state(), existsSync(file())]).toEqual(["idle", false]);
  });

  it("stays when a new one is asked for and then not wanted, and makes way for one that is", async () => {
    await copied();
    const before = waitingCopy(made.data)!.id;
    made.answer = () => Promise.resolve(1);
    await call("give:start");
    expect([await state(), waitingCopy(made.data)?.id]).toEqual(["kept", before]);
    await copied();
    expect(waitingCopy(made.data)!.id).not.toBe(before);
  });

  it("leaves nothing when it is stopped, or when the app was closed halfway", async () => {
    await gives();
    await call("give:stop");
    await vi.waitFor(() => expect(readdirSync(made.data)).toEqual([]));
    expect(await state()).toBe("idle");
    mkdirSync(copyFolder(made.data), { mode: 0o700 });
    writeFileSync(path.join(copyFolder(made.data), "copy.part"), "half");
    start();
    expect(readdirSync(made.data)).toEqual([]);
  });

  it("says that the disk is too full before it asks anything", async () => {
    made.free = 100 * 1024 * 1024;
    await call("give:start");
    expect((await call("give:state")).value).toEqual({ status: "failed", why: "full" });
    expect(made.dialogs).toEqual([]);
  });
});
