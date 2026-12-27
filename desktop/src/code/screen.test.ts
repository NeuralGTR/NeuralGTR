import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// Only electron is stood in for. The input helper is a real process speaking ngtr-input's JSON lines (its own checks
// are tested in desktop/native/input); the dialogs and macOS's permissions answer as each test says.
const ui = vi.hoisted(() => ({
  answers: [] as number[],
  asked: [] as string[],
  captureFails: false,
  trusted: true,
  recording: "granted",
  opened: [] as string[],
  setup: [] as unknown[],
  restarted: 0,
  userData: "",
  workspaces: [] as unknown[],
  shared: [] as number[],
  live: [] as Record<string, unknown>[],
}));

vi.mock("electron", () => {
  class BrowserWindow {
    static getAllWindows = () => [appWindow];
    private gone = false;
    webContents = { setWindowOpenHandler: () => {}, on: () => {}, executeJavaScript: async () => undefined };
    loadURL = async () => {};
    showInactive = () => {};
    hide = () => {};
    setBounds = () => {};
    setOpacity = () => {};
    setAlwaysOnTop = () => {};
    setVisibleOnAllWorkspaces = (_on: boolean, opts: unknown) => ui.workspaces.push(opts);
    setContentProtection = () => {};
    setIgnoreMouseEvents = () => {};
    getMediaSourceId = () => "window:777:0";
    isDestroyed = () => this.gone;
    destroy = () => {
      this.gone = true;
    };
  }
  // The app's own window, where the setup shows.
  const appWindow = {
    isDestroyed: () => false,
    isFocused: () => true,
    isMinimized: () => false,
    show: () => {},
    restore: () => {},
    webContents: { getURL: () => "neuralgtr://app/", send: (channel: string, data: unknown) => (channel === "screen:setup" ? ui.setup.push(data) : channel === "screen:live" && ui.live.push(data as Record<string, unknown>)) },
  };
  const display = { id: 1, bounds: { x: 0, y: 0, width: 1600, height: 900 }, workArea: { x: 0, y: 25, width: 1600, height: 875 }, scaleFactor: 1 };
  const keys = new Set<string>();
  return {
    app: { focus: () => {}, getPath: () => ui.userData, relaunch: () => ui.restarted++, quit: () => {}, getPreferredSystemLanguages: () => ["en-US"] },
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
    shell: { openExternal: async (u: string) => void ui.opened.push(u) },
    systemPreferences: { isTrustedAccessibilityClient: () => ui.trusted, getMediaAccessStatus: () => ui.recording },
    desktopCapturer: {
      getSources: async (o: { types: string[] }) => {
        if (ui.captureFails) throw new Error("Failed to get sources.");
        // Windows: one source per window id the system shares (the helper lists the windows).
        if (o.types.includes("window"))
          return ui.shared.map((id) => ({ id: `window:${id}:0`, name: `window ${id}`, thumbnail: { isEmpty: () => false, getSize: () => ({ width: 800, height: 600 }), toJPEG: () => Buffer.from("jpeg") } }));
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
  const reply = r.op === "hello" ? { trusted: cfg.trusted !== false, identifies: true, background: cfg.background !== false } : r.op === "at" ? { app: r.x < 800 ? cfg.left : cfg.right } : r.op === "front" ? { app: cfg.front } : r.op === "windows" ? { windows: cfg.windows ?? [] } : r.op === "app_click" ? { how: "pressed" } : {};
  process.stdout.write(JSON.stringify({ ok: true, ...reply }) + "\\n");
});
`,
);
chmodSync(helper, 0o755);

const textEdit = { pid: 501, name: "TextEdit", path: "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit", window: 9 };
const terminal = { pid: 502, name: "Terminal", path: "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal", window: 10 };
const onePassword = { pid: 503, name: "1Password", path: "/Applications/1Password.app/Contents/MacOS/1Password", window: 11 };
/** The other NeuralGTR desktop app, as each of the two sees the other: a program of its own, with its own process. */
const electronApp = { pid: 504, name: "NeuralGTR", path: "/Applications/NeuralGTR.app/Contents/MacOS/NeuralGTR", window: 13 };
const nativeApp = { pid: 505, name: "NeuralGTR Native", path: "/Applications/NeuralGTR Native.app/Contents/MacOS/neuralgtr-native", window: 14 };
const ownApp = { pid: process.pid, name: "NeuralGTR", path: process.execPath, window: 12 };

const setup = (c: { left?: object; right?: object; front?: object | null; trusted?: boolean; background?: boolean; windows?: object[] }) => writeFileSync(config, JSON.stringify({ left: textEdit, right: terminal, front: textEdit, ...c }));
const requests = (): { op: string; pid?: number; window?: number; fx?: number; fy?: number; text?: string }[] => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const sent = (op: string) => requests().filter((r) => r.op === op);

let mod: typeof import("./screen");
const platform = process.platform;
/**
 * macOS's permission checks run wherever the tests do. The app starts again as macOS, since what Screen Recording was
 * at launch is only read on macOS (otherwise a Linux run sees every grant as one that needs a restart).
 */
const asMac = () => {
  Object.defineProperty(process, "platform", { value: "darwin" });
  mod.useScreenControl(helper);
};
/** "Ask before using each app" in Settings. */
const askEachApp = () => mod.setScreenSettings({ ask: true, access: "allowed" });
const FIRST_USE = "Let NeuralGTR see and use your screen?";

beforeEach(async () => {
  vi.resetModules();
  Object.assign(ui, { answers: [], asked: [], captureFails: false, trusted: true, recording: "granted", opened: [], setup: [], restarted: 0, workspaces: [], shared: [], live: [] });
  ui.userData = mkdtempSync(path.join(dir, "user-"));
  mod = await import("./screen");
  mod.useScreenControl(helper);
  // Most tests start where the user already said yes to the first-use question.
  mod.setScreenSettings({ ask: false, access: "allowed" });
  writeFileSync(log, "");
  setup({});
});

afterEach(() => {
  mod.stopScreenControl();
  mod.stopAppControl();
  Object.defineProperty(process, "platform", { value: platform });
  rmSync(ui.userData, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("screen control in the main process", () => {
  it("is on by default where the helper is installed, and off without it, asking and running nothing", async () => {
    mod.setScreenSettings({ ask: false, access: "unset" });
    expect(mod.screenStatus()).toEqual({ enabled: true, installed: true, background: true });
    mod.useScreenControl(path.join(dir, "missing"));
    expect(mod.screenStatus()).toEqual({ enabled: false, installed: false, background: false });
    await expect(mod.screenTool("screen_click", { x: 1, y: 1 })).rejects.toThrow("isn't installed");
    expect(ui.asked).toEqual([]);
    expect(requests()).toEqual([]);
  });

  it("the first use ever asks in a native dialog; a yes is kept, so later uses ask nothing", async () => {
    mod.setScreenSettings({ ask: false, access: "unset" });
    ui.answers = [0];
    await mod.screenTool("screen_screenshot", {});
    expect(ui.asked).toEqual([FIRST_USE]);
    expect(mod.screenSettings()).toEqual({ ask: false, access: "allowed" });
    mod.stopScreenControl();
    await mod.screenTool("screen_screenshot", {});
    await mod.screenTool("screen_click", { x: 100, y: 200 });
    expect(ui.asked).toEqual([FIRST_USE]);
    expect(sent("click")).toHaveLength(1);
  });

  it("a no (or closing the dialog) is kept: the tools go off and nothing asks again until Settings turns it on", async () => {
    mod.setScreenSettings({ ask: false, access: "unset" });
    ui.answers = [1];
    await expect(mod.screenTool("screen_screenshot", {})).rejects.toThrow("said no to screen control");
    expect(requests()).toEqual([]);
    expect(mod.screenStatus()).toEqual({ enabled: false, installed: true, background: true });
    await expect(mod.screenTool("screen_screenshot", {})).rejects.toThrow("Settings → Tools → Screen control");
    expect(ui.asked).toEqual([FIRST_USE]);
    expect(requests()).toEqual([]);
    // Turning it on in Settings is the user's yes.
    mod.setScreenSettings({ ask: false, access: "allowed" });
    expect(mod.screenStatus()).toEqual({ enabled: true, installed: true, background: true });
    await mod.screenTool("screen_screenshot", {});
    expect(ui.asked).toEqual([FIRST_USE]);
  });

  it("turning screen control off in Settings ends a running one", async () => {
    await mod.screenTool("screen_screenshot", {});
    mod.setScreenSettings({ ask: false, access: "denied" });
    await expect(mod.screenTool("screen_click", { x: 10, y: 10 })).rejects.toThrow("said no to screen control");
    expect(sent("click")).toEqual([]);
  });

  it("an unreadable settings file means never asked", () => {
    writeFileSync(path.join(ui.userData, "screen-control.json"), "{ not json");
    expect(mod.screenSettings()).toEqual({ ask: false, access: "unset" });
    writeFileSync(path.join(ui.userData, "screen-control.json"), JSON.stringify({ ask: true, access: "yes please" }));
    expect(mod.screenSettings()).toEqual({ ask: true, access: "unset" });
  });

  it("once allowed, asks nothing more: the user's request is the go-ahead; clicks carry the app's pid", async () => {
    const shot = await mod.screenTool("screen_screenshot", {});
    expect(shot.output).toContain("1600×900");
    expect(shot.output).toContain("In front: TextEdit");
    expect((shot as { image?: string }).image).toMatch(/^data:image\/jpeg;base64,/);
    await mod.screenTool("screen_click", { x: 100, y: 200 });
    await mod.screenTool("screen_click", { x: 120, y: 200, clicks: 2 });
    await mod.screenTool("screen_type", { text: "hello" });
    expect(ui.asked).toEqual([]);
    expect(sent("hello")).toMatchObject([{ prompt: false }]);
    expect(sent("click")).toMatchObject([{ pid: textEdit.pid, count: 1 }, { pid: textEdit.pid, count: 2 }]);
    expect(sent("type")).toMatchObject([{ text: "hello", pid: textEdit.pid }]);
    // The overlay is skipped when looking for the app under the point.
    expect(sent("at")[0]).toMatchObject({ x: 100, y: 200, skip: [777] });
  });

  it.each([
    ["a terminal", { right: terminal }, "run_terminal"],
    ["a password manager", { right: onePassword }, "holds passwords"],
    ["NeuralGTR's own window (its own dialogs)", { right: ownApp }, "NeuralGTR's own window"],
    ["the Electron app, from the native one", { right: electronApp }, "NeuralGTR's own window"],
    ["the native app, from the Electron one", { right: nativeApp }, "NeuralGTR's own window"],
    ["no window", { right: null }, "no app window"],
  ])("refuses to click in %s, with or without the questions", async (_what, apps, why) => {
    setup(apps);
    await mod.screenTool("screen_screenshot", {});
    await expect(mod.screenTool("screen_click", { x: 900, y: 100 })).rejects.toThrow(why);
    askEachApp();
    ui.answers = [0];
    await mod.screenTool("screen_screenshot", {});
    await expect(mod.screenTool("screen_click", { x: 900, y: 100 })).rejects.toThrow(why);
    expect(ui.asked).toEqual(["Let NeuralGTR see and use your screen?"]);
    expect(sent("click")).toEqual([]);
  });

  it("refuses keys in a read-only app and screenshots over a password manager", async () => {
    setup({ front: terminal });
    await expect(mod.screenTool("screen_key", { keys: "cmd+q" })).rejects.toThrow("read-only");
    setup({ front: onePassword });
    await expect(mod.screenTool("screen_screenshot", {})).rejects.toThrow("no screenshot was taken");
    for (const front of [electronApp, nativeApp]) {
      setup({ front });
      await expect(mod.screenTool("screen_type", { text: "yes" })).rejects.toThrow("NeuralGTR's own window");
      await expect(mod.screenTool("screen_key", { keys: "Enter" })).rejects.toThrow("NeuralGTR's own window");
    }
    expect([...sent("key"), ...sent("type")]).toEqual([]);
  });

  it("needs a screenshot before a click, and a point inside it", async () => {
    await expect(mod.screenTool("screen_click", { x: 1, y: 1 })).rejects.toThrow("Take a screenshot first");
    await mod.screenTool("screen_screenshot", {});
    await expect(mod.screenTool("screen_click", { x: 1600, y: 1 })).rejects.toThrow("outside the last screenshot");
    expect(sent("click")).toEqual([]);
  });

  it("with the questions on, starts only after Start; a No starts no helper", async () => {
    askEachApp();
    expect(mod.screenSettings()).toEqual({ ask: true, access: "allowed" });
    ui.answers = [1];
    await expect(mod.screenTool("screen_screenshot", {})).rejects.toThrow("didn't allow screen control");
    expect(ui.asked).toEqual(["Let NeuralGTR see and use your screen?"]);
    expect(requests()).toEqual([]);
  });

  it("with the questions on, asks once per app, again after a No, and again after Stop", async () => {
    askEachApp();
    ui.answers = [0, 1];
    await mod.screenTool("screen_screenshot", {});
    await expect(mod.screenTool("screen_click", { x: 10, y: 10 })).rejects.toThrow("didn't allow screen control in TextEdit");
    expect(sent("click")).toEqual([]);
    ui.answers = [0];
    await mod.screenTool("screen_click", { x: 10, y: 10 });
    await mod.screenTool("screen_click", { x: 12, y: 10 });
    expect(ui.asked).toEqual(["Let NeuralGTR see and use your screen?", "Let it use TextEdit?", "Let it use TextEdit?"]);
    expect(sent("click")).toHaveLength(2);
    mod.stopScreenControl();
    ui.answers = [1];
    await expect(mod.screenTool("screen_click", { x: 10, y: 10 })).rejects.toThrow("didn't allow screen control");
    expect(ui.asked.at(-1)).toBe("Let NeuralGTR see and use your screen?");
  });

  it("with the questions on, doesn't type right after asking (the dialog took the keyboard)", async () => {
    askEachApp();
    ui.answers = [0, 0];
    const first = await mod.screenTool("screen_type", { text: "hello" });
    expect(first.output).toContain("click into TextEdit's window again");
    expect(sent("type")).toEqual([]);
    await mod.screenTool("screen_type", { text: "hello" });
    expect(sent("type")).toMatchObject([{ text: "hello", pid: textEdit.pid }]);
  });

  it("turning the questions on ends a running screen control, so allowed apps are asked about again", async () => {
    await mod.screenTool("screen_screenshot", {});
    askEachApp();
    ui.answers = [1];
    await expect(mod.screenTool("screen_click", { x: 10, y: 10 })).rejects.toThrow("didn't allow screen control");
    expect(sent("click")).toEqual([]);
  });

  it("needs no setup outside macOS", () => {
    Object.defineProperty(process, "platform", { value: "linux" });
    ui.trusted = false;
    expect(mod.screenPermissions()).toEqual({ needed: false, accessibility: "granted", screenRecording: "granted" });
  });

  it.each([
    ["Accessibility missing", { trusted: false }, { accessibility: "missing", screenRecording: "granted" }, "needs the Accessibility permission"],
    ["Screen Recording missing", { recording: "denied" }, { accessibility: "granted", screenRecording: "missing" }, "needs the Screen Recording permission"],
    ["both missing", { trusted: false, recording: "denied" }, { accessibility: "missing", screenRecording: "missing" }, "Accessibility and Screen Recording permissions"],
  ])("on macOS with %s, shows the setup in the window and starts nothing", async (_what, perms, status, why) => {
    asMac();
    Object.assign(ui, perms);
    await expect(mod.screenTool("screen_screenshot", {})).rejects.toThrow(why);
    expect(ui.setup).toEqual([{ needed: true, ...status }]);
    expect(requests()).toEqual([]);
    expect(ui.asked).toEqual([]);
  });

  it("on macOS, a Screen Recording grant made after launch needs a restart, which the setup offers", async () => {
    asMac();
    ui.recording = "denied";
    mod.useScreenControl(helper);
    ui.recording = "granted";
    expect(mod.screenPermissions()).toMatchObject({ screenRecording: "restart" });
    await expect(mod.screenTool("screen_screenshot", {})).rejects.toThrow("only after NeuralGTR restarts");
    expect(ui.setup).toHaveLength(1);
    mod.restartForScreenControl();
    expect(ui.restarted).toBe(1);
  });

  it("on macOS, the helper's own Accessibility check counts too", async () => {
    asMac();
    setup({ trusted: false });
    await expect(mod.screenTool("screen_screenshot", {})).rejects.toThrow("Accessibility");
    expect(ui.setup).toMatchObject([{ accessibility: "missing" }]);
  });

  it("puts its glow and bar on every Space without switching macOS's process type (which hides the app's windows)", async () => {
    await mod.screenTool("screen_screenshot", {});
    expect(ui.workspaces.length).toBeGreaterThan(0);
    for (const opts of ui.workspaces) expect(opts).toMatchObject({ skipTransformProcessType: true });
  });

  it("opens the right System Settings pane", async () => {
    asMac();
    await mod.openScreenSettings("accessibility");
    await mod.openScreenSettings("screen-recording");
    expect(ui.opened).toEqual([
      "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
      "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
    ]);
  });

  it("a screenshot the system refuses: the setup again on macOS, a plain error elsewhere", async () => {
    ui.captureFails = true;
    await expect(mod.screenTool("screen_screenshot", {})).rejects.toThrow("didn't share the screen");
    mod.stopScreenControl();
    asMac();
    await mod.screenTool("screen_screenshot", {}).catch(() => {});
    ui.recording = "denied";
    await expect(mod.screenTool("screen_screenshot", {})).rejects.toThrow("Screen Recording");
    expect(ui.setup).toHaveLength(1);
    await expect(mod.screenTool("screen_click", { x: 100, y: 200 })).rejects.toThrow("Take a screenshot first");
  });
});

/** An app's window as the helper lists it (front to back), in its own units. */
const win = (app: { pid: number; name: string; path: string }, window: number, title: string, x = 0) => ({ ...app, window, title, x, y: 0, width: 800, height: 600 });
const notes = { pid: 601, name: "Notes", path: "/System/Applications/Notes.app/Contents/MacOS/Notes" };

describe.skipIf(process.platform === "win32")("background app control in the main process", () => {
  beforeEach(() => {
    vi.stubEnv("WAYLAND_DISPLAY", "");
    vi.stubEnv("XDG_SESSION_TYPE", "");
    setup({ windows: [win(ownApp, 12, "NeuralGTR"), win(electronApp, 13, "NeuralGTR"), win(nativeApp, 14, "NeuralGTR Native"), win(notes, 21, "Shopping"), win(notes, 22, "Ideas"), win(textEdit, 9, "draft.txt"), win(terminal, 10, "zsh"), win(onePassword, 11, "Vault")] });
    ui.shared = [9, 10, 11, 12, 21, 22];
  });
  afterEach(() => vi.unstubAllEnvs());

  it("pictures one window and clicks in it by its place in the window, with no glow, bar or Esc key", async () => {
    const shot = await mod.screenTool("app_screenshot", { app: "notes", window: "ideas" });
    expect(shot.output).toContain('Notes\'s window "Ideas", 800×600');
    expect(shot.image).toMatch(/^data:image\/jpeg;base64,/);
    const click = await mod.screenTool("app_click", { app: "Notes", x: 400, y: 150 });
    expect(click.output).toContain("pressed the control there");
    expect(sent("app_click")).toEqual([expect.objectContaining({ pid: 601, window: 22, fx: 0.5, fy: 0.25 })]);
    await mod.screenTool("app_type", { app: "Notes", text: "milk" });
    expect(sent("app_type")).toEqual([expect.objectContaining({ pid: 601, window: 22, text: "milk" })]);
    // Nothing of the whole-screen control: no overlay windows, no global Esc, no screen-wide input.
    expect(ui.workspaces).toEqual([]);
    expect(sent("click").length + sent("type").length + sent("at").length).toBe(0);
  });

  it("refuses what screen control refuses, and points that aren't in the app's last picture", async () => {
    // (call, why) — each refused before anything is sent to the window.
    const cases: [string, Record<string, unknown>, string][] = [
      ["app_click", { app: "TextEdit", x: 1, y: 1 }, "Take an app_screenshot of TextEdit first"],
      ["app_screenshot", { app: "1Password" }, "holds passwords"],
      ["app_type", { app: "Terminal", text: "rm -rf ~" }, "read-only"],
      ["app_key", { app: "1Password", keys: "Enter" }, "holds passwords"],
      ["app_screenshot", { app: "NeuralGTR" }, "No open window"],
      ["app_screenshot", { app: "Mail" }, "Open apps: Notes, TextEdit, Terminal, 1Password."],
      ["app_screenshot", { app: "Notes", window: "Recipes" }, 'no window titled "Recipes"'],
      ["app_screenshot", { app: "" }, "app must be"],
    ];
    for (const [name, args, why] of cases) await expect(mod.screenTool(name, args), name).rejects.toThrow(why);
    await mod.screenTool("app_screenshot", { app: "Terminal" });
    await mod.screenTool("app_screenshot", { app: "TextEdit" });
    await expect(mod.screenTool("app_click", { app: "TextEdit", x: 800, y: 1 })).rejects.toThrow("outside the last app_screenshot");
    expect(sent("app_click").length + sent("app_type").length + sent("app_key").length).toBe(0);
  });

  it("lists the apps with what they may be used for", async () => {
    const list = await mod.screenTool("app_list", {});
    expect(list.output).toContain('- Notes: "Shopping", "Ideas"');
    expect(list.output).toContain("- Terminal (read-only: screenshots only)");
    expect(list.output).toContain("- 1Password (off limits");
  });

  it("asks the first use, and per app only with Ask before using each app on", async () => {
    mod.setScreenSettings({ ask: false, access: "unset" });
    ui.answers = [1];
    await expect(mod.screenTool("app_list", {})).rejects.toThrow("said no to screen control");
    expect(ui.asked).toEqual([FIRST_USE]);
    mod.setScreenSettings({ ask: true, access: "allowed" });
    ui.answers = [1, 0];
    await expect(mod.screenTool("app_screenshot", { app: "Notes" })).rejects.toThrow("didn't allow NeuralGTR to use Notes");
    await mod.screenTool("app_screenshot", { app: "Notes" });
    await mod.screenTool("app_click", { app: "Notes", x: 1, y: 1 });
    expect(ui.asked.slice(1)).toEqual(["Let it use Notes in the background?", "Let it use Notes in the background?"]);
    // Turning the questions on again forgets the apps allowed so far.
    mod.setScreenSettings({ ask: true, access: "allowed" });
    ui.answers = [1];
    await expect(mod.screenTool("app_screenshot", { app: "Notes" })).rejects.toThrow("didn't allow");
  });

  it("reminds the model in every whole-screen picture to go back to the app_* tools, where they work", async () => {
    const shot = await mod.screenTool("screen_screenshot", {});
    expect(shot.output).toContain("use the app_* tools instead");
    mod.stopScreenControl();
    vi.stubEnv("WAYLAND_DISPLAY", "wayland-0");
    Object.defineProperty(process, "platform", { value: "linux" });
    expect((await mod.screenTool("screen_screenshot", {})).output).not.toContain("app_* tools");
  });

  it("shows the window live in the app's own window, with a pointer where the model clicked, until control stops", async () => {
    await expect(mod.showLiveApp()).rejects.toThrow("Nothing is being shown");
    await mod.screenTool("app_screenshot", { app: "Notes", window: "Ideas" });
    await vi.waitFor(() => expect(ui.live[0]).toMatchObject({ app: "Notes", title: "Ideas", image: expect.stringMatching(/^data:image\/jpeg;base64,/) }));
    expect(ui.live[0]).not.toHaveProperty("point");
    await mod.screenTool("app_click", { app: "Notes", x: 400, y: 150 });
    await vi.waitFor(() => expect(ui.live.at(-1)).toMatchObject({ point: { x: 0.5, y: 0.25 } }), { timeout: 2000 });
    // Show window brings forward only the window being shown, whatever the page might ask for.
    await mod.showLiveApp();
    expect(sent("show")).toEqual([expect.objectContaining({ pid: 601, window: 22 })]);
    mod.stopAppControl();
    expect(ui.live.at(-1)).toEqual({ ended: true });
    await expect(mod.showLiveApp()).rejects.toThrow("Nothing is being shown");
  });

  it("opens only installed apps, in the background, and waits for the window; refused apps stay closed", async () => {
    // Linux's installed apps: .desktop entries in XDG_DATA_DIRS; `gio launch` starts one (here it opens a window).
    const share = mkdtempSync(path.join(dir, "share-"));
    mkdirSync(path.join(share, "applications"));
    const desktop = (id: string, body: string) => writeFileSync(path.join(share, "applications", `${id}.desktop`), `[Desktop Entry]\nType=Application\n${body}\n`);
    desktop("org.gnome.gedit", "Name=Text Editor\nExec=gedit %U");
    desktop("bitwarden", "Name=Bitwarden\nExec=/opt/Bitwarden/bitwarden");
    desktop("org.gnome.Terminal", "Name=Terminal\nExec=gnome-terminal");
    const bin = mkdtempSync(path.join(dir, "bin-"));
    writeFileSync(
      path.join(bin, "gio"),
      `#!${process.execPath}
const fs = require("fs");
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ op: "gio", args: process.argv.slice(2) }) + "\\n");
const cfg = JSON.parse(fs.readFileSync(${JSON.stringify(config)}, "utf8"));
cfg.windows.push({ pid: 701, name: "gedit", path: "/usr/bin/gedit", window: 70, title: "Untitled Document 1", x: 0, y: 0, width: 800, height: 600 });
fs.writeFileSync(${JSON.stringify(config)}, JSON.stringify(cfg));
`,
    );
    chmodSync(path.join(bin, "gio"), 0o755);
    vi.stubEnv("XDG_DATA_DIRS", share);
    vi.stubEnv("HOME", dir);
    vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
    Object.defineProperty(process, "platform", { value: "linux" });

    const opened = await mod.screenTool("app_open", { app: "text editor" });
    expect(opened.output).toContain('Text Editor is open in the background. Its windows, front to back: "Untitled Document 1"');
    expect(sent("gio")).toEqual([{ op: "gio", args: ["launch", path.join(share, "applications", "org.gnome.gedit.desktop")] }]);
    // Refused apps, programs that aren't installed apps, and NeuralGTR are never started.
    for (const [app, why] of [
      ["Bitwarden", "holds passwords"],
      ["terminal", "use run_terminal"],
      ["rm", 'No app called "rm" is installed'],
    ])
      await expect(mod.screenTool("app_open", { app }), app).rejects.toThrow(why);
    expect(sent("gio")).toHaveLength(1);
  });

  it("says where background control can't run, and when the system won't share the window", async () => {
    setup({ background: false, windows: [] });
    await expect(mod.screenTool("app_list", {})).rejects.toThrow("Use the screen_* tools instead");
    mod.stopAppControl();
    setup({ windows: [win(notes, 21, "Shopping")] });
    ui.shared = [];
    await expect(mod.screenTool("app_screenshot", { app: "Notes" })).rejects.toThrow("minimized or on another desktop");
    vi.stubEnv("WAYLAND_DISPLAY", "wayland-0");
    Object.defineProperty(process, "platform", { value: "linux" });
    expect(mod.screenStatus().background).toBe(false);
  });
});
