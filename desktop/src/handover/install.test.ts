import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { EventEmitter, once } from "node:events";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A stand-in for Electron with what the handover uses of it; the door, the files and the lines are the real ones. */
const made = vi.hoisted(() => ({ home: "", data: "", handlers: new Map<string, (e: unknown, a: unknown) => Promise<{ ok: boolean; value?: unknown; error?: string }>>(), dialogs: [] as { buttons: string[]; defaultId: number; cancelId: number; detail: string }[], answer: () => Promise.resolve(1), sent: [] as [string, unknown][], windows: [] as { webContents: unknown }[] }));
vi.mock("node:os", async (real) => ({ ...(await real<typeof os>()), homedir: () => made.home }));
vi.mock("electron", () => ({
  app: { getPath: () => made.data, getPreferredSystemLanguages: () => ["en"], isPackaged: true },
  ipcMain: { handle: (c: string, fn: never) => made.handlers.set(c, fn) },
  dialog: { showMessageBox: async (...a: unknown[]) => (made.dialogs.push(a.at(-1) as never), { response: await made.answer() }) },
  BrowserWindow: { fromWebContents: () => made.windows[0], getAllWindows: () => made.windows },
}));

const { installHandover } = await import("./install");
const { doorFolder, handoverOn } = await import("./door");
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
const doorIsOpen = () => existsSync(path.join(doorFolder(made.home), "door.json"));

beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "ngtr-hi-"));
  [made.home, made.data, to] = ["home", "electron", "native"].map((n) => path.join(base, n));
  made.handlers.clear();
  Object.assign(made, { dialogs: [], sent: [], answer: () => Promise.resolve(1) });
  page = new Page();
  made.windows = [{ webContents: page }];
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("the flag", () => {
  it("is off unless it says 1, and nothing of the handover is there then", () => {
    expect([{}, { NEURALGTR_HANDOVER: "" }, { NEURALGTR_HANDOVER: "true" }, { NEURALGTR_HANDOVER: "0" }].map((e) => handoverOn(e))).toEqual([false, false, false, false]);
    expect(handoverOn({ NEURALGTR_HANDOVER: "1" })).toBe(true);
    installHandover(async () => []);
    expect([...made.handlers.keys()]).toEqual([]);
  });
});

describe("the Electron app's side", () => {
  beforeEach(() => installHandover(async () => [{ what: "provider", name: "OpenAI" }], true));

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
