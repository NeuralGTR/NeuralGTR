import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// Only electron is stood in for. The input helper is a real process speaking ngtr-input's JSON lines (its own checks
// are tested in desktop/native/input); the dialogs answer as each test says.
const ui = vi.hoisted(() => ({ answers: [] as number[], asked: [] as string[], captureFails: false }));

vi.mock("electron", () => {
  class BrowserWindow {
    private gone = false;
    webContents = { setWindowOpenHandler: () => {}, on: () => {}, executeJavaScript: async () => undefined };
    loadURL = async () => {};
    showInactive = () => {};
    hide = () => {};
    setBounds = () => {};
    setOpacity = () => {};
    setAlwaysOnTop = () => {};
    setVisibleOnAllWorkspaces = () => {};
    setContentProtection = () => {};
    setIgnoreMouseEvents = () => {};
    getMediaSourceId = () => "window:777:0";
    isDestroyed = () => this.gone;
    destroy = () => {
      this.gone = true;
    };
  }
  const display = { id: 1, bounds: { x: 0, y: 0, width: 1600, height: 900 }, workArea: { x: 0, y: 25, width: 1600, height: 875 }, scaleFactor: 1 };
  const keys = new Set<string>();
  return {
    app: { focus: () => {} },
    BrowserWindow,
    dialog: {
      showMessageBox: async (o: { message: string }) => {
        ui.asked.push(o.message);
        return { response: ui.answers.shift() ?? 1 };
      },
    },
    globalShortcut: { isRegistered: (k: string) => keys.has(k), register: (k: string) => keys.add(k), unregister: (k: string) => keys.delete(k) },
    screen: { getPrimaryDisplay: () => display, getAllDisplays: () => [display], dipToScreenPoint: (p: unknown) => p },
    session: { fromPartition: () => ({ setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {} }) },
    desktopCapturer: {
      getSources: async () => {
        if (ui.captureFails) throw new Error("Failed to get sources.");
        return [{ display_id: "1", thumbnail: { isEmpty: () => false, getSize: () => ({ width: 1600, height: 900 }), toJPEG: () => Buffer.from("jpeg") } }];
      },
    },
  };
});

const dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-screen-"));
const log = path.join(dir, "requests.jsonl");
const config = path.join(dir, "screen.json");
const helper = path.join(dir, "fake-input");
// x < 800 is TextEdit, x >= 800 is the app in `right`; `front` has the keyboard.
writeFileSync(
  helper,
  `#!${process.execPath}
const fs = require("fs");
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const cfg = JSON.parse(fs.readFileSync(${JSON.stringify(config)}, "utf8"));
  fs.appendFileSync(${JSON.stringify(log)}, line + "\\n");
  const r = JSON.parse(line);
  const reply = r.op === "hello" ? { trusted: true, identifies: true } : r.op === "at" ? { app: r.x < 800 ? cfg.left : cfg.right } : r.op === "front" ? { app: cfg.front } : {};
  process.stdout.write(JSON.stringify({ ok: true, ...reply }) + "\\n");
});
`,
);
chmodSync(helper, 0o755);

const textEdit = { pid: 501, name: "TextEdit", path: "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit", window: 9 };
const terminal = { pid: 502, name: "Terminal", path: "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal", window: 10 };
const onePassword = { pid: 503, name: "1Password", path: "/Applications/1Password.app/Contents/MacOS/1Password", window: 11 };
const ownApp = { pid: process.pid, name: "NeuralGTR", path: process.execPath, window: 12 };

const setup = (c: { left?: object; right?: object; front?: object | null }) => writeFileSync(config, JSON.stringify({ left: textEdit, right: terminal, front: textEdit, ...c }));
const requests = (): { op: string; pid?: number }[] => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const sent = (op: string) => requests().filter((r) => r.op === op);

let mod: typeof import("./screen");

beforeEach(async () => {
  vi.resetModules();
  mod = await import("./screen");
  mod.useScreenControl(helper, true);
  writeFileSync(log, "");
  setup({});
  ui.answers = [];
  ui.asked = [];
  ui.captureFails = false;
});

afterEach(() => mod.stopScreenControl());

describe.skipIf(process.platform === "win32")("screen control in the main process", () => {
  it("is off without the flag or the helper, and then never asks or runs anything", async () => {
    mod.useScreenControl(helper, false);
    expect(mod.screenStatus()).toEqual({ enabled: false });
    await expect(mod.screenTool("screen_screenshot", {})).rejects.toThrow("off");
    mod.useScreenControl(path.join(dir, "missing"), true);
    expect(mod.screenStatus()).toEqual({ enabled: false });
    await expect(mod.screenTool("screen_click", { x: 1, y: 1 })).rejects.toThrow("off");
    expect(ui.asked).toEqual([]);
    expect(requests()).toEqual([]);
  });

  it("starts only when the user says Start, and a No starts no helper", async () => {
    ui.answers = [1];
    await expect(mod.screenTool("screen_screenshot", {})).rejects.toThrow("didn't allow screen control");
    expect(ui.asked).toEqual(["Let NeuralGTR see and use your screen?"]);
    expect(requests()).toEqual([]);
  });

  it("takes a screenshot, asks once for an app, then clicks in it with the app's pid", async () => {
    ui.answers = [0, 0];
    const shot = await mod.screenTool("screen_screenshot", {});
    expect(shot.output).toContain("1600×900");
    expect(shot.output).toContain("In front: TextEdit");
    expect((shot as { image?: string }).image).toMatch(/^data:image\/jpeg;base64,/);
    await mod.screenTool("screen_click", { x: 100, y: 200 });
    await mod.screenTool("screen_click", { x: 120, y: 200, clicks: 2 });
    expect(ui.asked).toEqual(["Let NeuralGTR see and use your screen?", "Let it use TextEdit?"]);
    expect(sent("click")).toMatchObject([{ pid: textEdit.pid, count: 1 }, { pid: textEdit.pid, count: 2 }]);
    // The overlay is skipped when looking for the app under the point.
    expect(sent("at")[0]).toMatchObject({ x: 100, y: 200, skip: [777] });
  });

  it.each([
    ["a terminal", { right: terminal }, "run_terminal"],
    ["a password manager", { right: onePassword }, "holds passwords"],
    ["NeuralGTR's own window (its own dialogs)", { right: ownApp }, "NeuralGTR's own window"],
    ["no window", { right: null }, "no app window"],
  ])("refuses to click in %s without asking", async (_what, apps, why) => {
    setup(apps);
    ui.answers = [0];
    await mod.screenTool("screen_screenshot", {});
    await expect(mod.screenTool("screen_click", { x: 900, y: 100 })).rejects.toThrow(why);
    expect(ui.asked).toHaveLength(1);
    expect(sent("click")).toEqual([]);
  });

  it("says what to allow when the system refuses the screenshot (no Screen Recording permission)", async () => {
    ui.answers = [0];
    ui.captureFails = true;
    await expect(mod.screenTool("screen_screenshot", {})).rejects.toThrow(process.platform === "darwin" ? "Screen Recording" : "didn't share the screen");
    await expect(mod.screenTool("screen_click", { x: 100, y: 200 })).rejects.toThrow("Take a screenshot first");
  });

  it("clicks nothing when the user doesn't allow the app, and asks again next time", async () => {
    ui.answers = [0, 1];
    await mod.screenTool("screen_screenshot", {});
    await expect(mod.screenTool("screen_click", { x: 10, y: 10 })).rejects.toThrow("didn't allow screen control in TextEdit");
    expect(sent("click")).toEqual([]);
    ui.answers = [0];
    await mod.screenTool("screen_click", { x: 10, y: 10 });
    expect(ui.asked.at(-1)).toBe("Let it use TextEdit?");
    expect(sent("click")).toHaveLength(1);
  });

  it("doesn't type right after asking (the dialog took the keyboard), and types on the next call", async () => {
    ui.answers = [0, 0];
    const first = await mod.screenTool("screen_type", { text: "hello" });
    expect(first.output).toContain("click into TextEdit's window again");
    expect(sent("type")).toEqual([]);
    await mod.screenTool("screen_type", { text: "hello" });
    expect(sent("type")).toMatchObject([{ text: "hello", pid: textEdit.pid }]);
  });

  it("refuses keys in a read-only app and screenshots over a password manager", async () => {
    setup({ front: terminal });
    ui.answers = [0];
    await expect(mod.screenTool("screen_key", { keys: "cmd+q" })).rejects.toThrow("read-only");
    setup({ front: onePassword });
    await expect(mod.screenTool("screen_screenshot", {})).rejects.toThrow("no screenshot was taken");
    expect(sent("key")).toEqual([]);
  });

  it("needs a screenshot before a click, and a point inside it", async () => {
    ui.answers = [0, 0];
    await expect(mod.screenTool("screen_click", { x: 1, y: 1 })).rejects.toThrow("Take a screenshot first");
    await mod.screenTool("screen_screenshot", {});
    await expect(mod.screenTool("screen_click", { x: 1600, y: 1 })).rejects.toThrow("outside the last screenshot");
    expect(sent("click")).toEqual([]);
  });

  it("forgets approvals when stopped: the next call asks to start again", async () => {
    ui.answers = [0, 0];
    await mod.screenTool("screen_screenshot", {});
    await mod.screenTool("screen_click", { x: 10, y: 10 });
    mod.stopScreenControl();
    ui.answers = [1];
    await expect(mod.screenTool("screen_click", { x: 10, y: 10 })).rejects.toThrow("didn't allow screen control");
    expect(ui.asked.at(-1)).toBe("Let NeuralGTR see and use your screen?");
    expect(sent("click")).toHaveLength(1);
  });
});
