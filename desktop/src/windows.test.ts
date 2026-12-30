import { EventEmitter } from "node:events";

import { beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({ handlers: new Map<string, (e: unknown, arg?: unknown) => unknown>(), focused: null as unknown }));
vi.mock("electron", () => ({
  BrowserWindow: { getFocusedWindow: () => ipc.focused },
  ipcMain: { handle: (channel: string, fn: (e: unknown, arg?: unknown) => unknown) => ipc.handlers.set(channel, fn) },
}));

const { appWindows } = await import("./windows");
const { parseSaved, toSave } = await import("./windows-machine");

/** What Electron's window does here, as far as windows.ts asks. */
class FakeWindow extends EventEmitter {
  sent: [string, unknown][] = [];
  gone = false;
  webContents = Object.assign(new EventEmitter(), { send: (channel: string, data: unknown) => this.sent.push([channel, data]) });
  constructor(readonly id: string) {
    super();
  }
  isDestroyed = () => this.gone;
  isMinimized = () => false;
  isMaximized = () => false;
  isFullScreen = () => false;
  getNormalBounds = () => ({ x: 10, y: 10, width: 800, height: 600 });
  show = () => undefined;
  focus = () => {
    ipc.focused = this;
    this.emit("focus");
  };
  close = () => {
    this.emit("close");
    this.gone = true;
    if (ipc.focused === this) ipc.focused = null;
    this.emit("closed");
  };
  got = (channel: string) => this.sent.filter(([c]) => c === channel).map(([, d]) => d);
}

let made: FakeWindow[];
let saved: unknown;
let looks: [string, boolean][];
let app: ReturnType<typeof appWindows>;
const start = (from: unknown = null) => {
  made = [];
  looks = [];
  ipc.focused = null;
  app = appWindows(parseSaved(from), {
    create: (r) => {
      const w = new FakeWindow(r.id);
      made.push(w);
      ipc.focused = w;
      return w as never;
    },
    save: (s) => (saved = JSON.parse(JSON.stringify(toSave(s)))),
    look: (w, dark) => void looks.push([(w as unknown as FakeWindow).id, dark]),
  });
  app.restore();
};
type Answer = { ok: boolean; value?: unknown; error?: string };
const call = (win: FakeWindow, channel: string, arg?: unknown, url = "neuralgtr://app/app") => ipc.handlers.get(channel)!({ sender: win.webContents, senderFrame: { url } }, arg) as Answer;
const ids = () => made.filter((w) => !w.gone).map((w) => w.id);

beforeEach(() => start());

describe("windows", () => {
  it("opens the main window first, and moves a session to a window of its own, once its page is up", () => {
    const [main] = made;
    expect(call(main, "windows:ready").value).toMatchObject({ id: "main", tabs: null });
    call(main, "windows:tabs", { tabs: ["s1", "s2"], active: "s2" });
    expect(call(main, "windows:move", { session: "s2" })).toEqual({ ok: true, value: null });
    expect(call(made[1], "windows:ready").value).toMatchObject({ tabs: ["s2"], active: "s2" });
    expect(main.got("windows:changed").at(-1)).toMatchObject([{ id: "main" }, { kind: "code", tabs: ["s2"] }]);
  });

  it("moves a session to another window, or shows the one that has it", () => {
    const [main] = made;
    call(main, "windows:ready");
    call(main, "windows:move", { session: "s1" });
    const code = made[1];
    call(code, "windows:ready");
    call(code, "windows:tabs", { tabs: ["s1"], active: "s1" });
    call(code, "windows:move", { session: "s1", to: "main" });
    expect(main.got("windows:open-session")).toEqual(["s1"]);
    expect(ipc.focused).toBe(main);
    expect(call(main, "windows:show", { session: "s1" })).toEqual({ ok: true, value: true });
    expect(ipc.focused).toBe(code);
    expect(call(code, "windows:show", { session: "s1" }).value).toBe(false);
    expect(call(main, "windows:show", { session: "nobody" }).value).toBe(false);
  });

  it("brings the windows and their tabs back after quitting", () => {
    call(made[0], "windows:ready");
    call(made[0], "windows:tabs", { tabs: ["s1"], active: "s1" });
    call(made[0], "windows:move", { session: "s2" });
    app.quit();
    for (const w of [...made]) w.close();
    start(saved);
    expect(ids()).toHaveLength(2);
    expect(made.map((w) => (call(w, "windows:ready").value as { tabs: string[] }).tabs)).toEqual([["s1"], ["s2"]]);
  });

  it("dresses the window that asked, and only that one, in its page's light or dark", () => {
    call(made[0], "windows:move", { session: "s1" });
    call(made[1], "windows:look", { dark: true });
    call(made[0], "windows:look", { dark: false });
    expect(looks).toEqual([[made[1].id, true], ["main", false]]);
  });

  it("opens one window when asked for with none open, and shows the last one used otherwise", () => {
    app.newWindow();
    made[0].focus();
    app.show();
    expect(ids()).toHaveLength(2);
    expect(ipc.focused).toBe(made[0]);
    for (const w of [...made]) w.close();
    app.show();
    expect(ids()).toHaveLength(1);
  });

  it("sends a menu command to the window it is for, opening the main one when it's closed", () => {
    const [main] = made;
    call(main, "windows:ready");
    app.newWindow();
    const code = made[1];
    call(code, "windows:ready");
    app.command("new-chat");
    app.command("new-tab");
    expect(code.got("command")).toEqual(["new-chat", "new-tab"]);
    app.command("settings");
    expect(main.got("command")).toEqual(["settings"]);
    main.close();
    code.focus();
    app.command("settings");
    // It waits for the new window's page.
    expect(call(made[2], "windows:ready").value).toMatchObject({ id: "main", commands: ["settings"] });
    expect(call(made[2], "windows:ready").value).toMatchObject({ commands: [] });
  });

  it("shows a notification's session where it is a tab, else in the main window", () => {
    const [main] = made;
    call(main, "windows:ready");
    call(main, "windows:move", { session: "s1" });
    call(made[1], "windows:ready");
    main.focus();
    app.showSession("s1");
    expect(ipc.focused).toBe(made[1]);
    app.showSession("s9");
    expect(main.got("windows:open-session")).toEqual(["s9"]);
  });
});

describe("refusals", () => {
  it("answers only the app's own pages, in windows it opened", () => {
    for (const channel of ipc.handlers.keys()) {
      expect(() => call(made[0], channel, {}, "https://example.com/")).toThrow("Not allowed.");
      expect(() => call(new FakeWindow("stranger"), channel, {})).toThrow("Not allowed.");
    }
  });

  it.each([
    ["windows:move", { session: "../../etc" }],
    ["windows:move", {}],
    ["windows:move", { session: "s1", to: "nowhere" }],
    ["windows:move", { session: "s1", to: "main" }],
    ["windows:tabs", { tabs: ["a b"] }],
    ["windows:tabs", null],
    ["windows:main", { command: "Quit; now" }],
    ["windows:look", { dark: "yes" }],
  ])("%s with %j", (channel, arg) => {
    expect(call(made[0], channel, arg).ok).toBe(false);
    expect(ids()).toEqual(["main"]);
  });

  it("stops at ten windows", () => {
    for (let i = 0; i < 9; i++) expect(call(made[0], "windows:new").ok).toBe(true);
    expect(call(made[0], "windows:new")).toEqual({ ok: false, error: "TOO_MANY" });
    app.newWindow();
    expect(ids()).toHaveLength(10);
  });
});
