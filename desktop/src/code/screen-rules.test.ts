import { describe, expect, it } from "vitest";

import {
  actionQuestion,
  findApp,
  findInstalled,
  openRefusal,
  parseDesktopEntry,
  type InstalledApp,
  parseAppCall,
  pickWindow,
  toWindow,
  type AppAction,
  type AppWindow,
  appKey,
  approved,
  classifyApp,
  isNeuralGtr,
  isOn,
  isPaused,
  parseScreenCall,
  refusal,
  shotSize,
  toScreen,
  transition,
  type ScreenEvent,
  type ScreenPhase,
} from "./screen-rules.js";

const app = (name: string, path = "") => ({ pid: 42, name, path });

describe("which apps screen control may use", () => {
  it.each([
    // Password managers and the system's credential prompts: nothing at all.
    ["1Password 7", "/Applications/1Password 7.app/Contents/MacOS/1Password 7", "blocked"],
    ["1Password", "/Applications/1Password.app/Contents/MacOS/1Password", "blocked"],
    ["Bitwarden", "C:\\Program Files\\Bitwarden\\Bitwarden.exe", "blocked"],
    ["KeePassXC", "/usr/bin/keepassxc", "blocked"],
    ["Keychain Access", "/System/Applications/Utilities/Keychain Access.app/Contents/MacOS/Keychain Access", "blocked"],
    ["Passwords", "/System/Applications/Passwords.app/Contents/MacOS/Passwords", "blocked"],
    ["SecurityAgent", "/System/Library/Frameworks/Security.framework/Versions/A/MachServices/SecurityAgent.bundle/Contents/MacOS/SecurityAgent", "blocked"],
    ["Credential Dialog Xaml Host", "C:\\Windows\\System32\\CredentialUIBroker.exe", "blocked"],
    ["Consent", "C:\\Windows\\System32\\consent.exe", "blocked"],
    // Terminals and system settings: seen, not used.
    ["Terminal", "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal", "read-only"],
    ["iTerm2", "/Applications/iTerm.app/Contents/MacOS/iTerm2", "read-only"],
    ["Windows Terminal", "C:\\Program Files\\WindowsApps\\Microsoft.WindowsTerminal\\WindowsTerminal.exe", "read-only"],
    ["Windows PowerShell", "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "read-only"],
    ["Gnome-terminal", "/usr/libexec/gnome-terminal-server", "read-only"],
    ["konsole", "/usr/bin/konsole", "read-only"],
    ["System Settings", "/System/Applications/System Settings.app/Contents/MacOS/System Settings", "read-only"],
    ["Registry Editor", "C:\\Windows\\regedit.exe", "read-only"],
    ["Task Manager", "C:\\Windows\\System32\\Taskmgr.exe", "read-only"],
    ["Gnome-control-center", "/usr/bin/gnome-control-center", "read-only"],
    // Everything else is asked about.
    ["TextEdit", "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit", "ask"],
    ["Notepad", "C:\\Windows\\System32\\notepad.exe", "ask"],
    ["Gedit", "/usr/bin/gedit", "ask"],
    ["Terminology Notes", "/Applications/Terminology Notes.app/Contents/MacOS/Terminology Notes", "ask"],
    ["Password Gen Game", "", "ask"],
  ])("%s → %s", (name, path, kind) => {
    expect(classifyApp({ name, path }).kind).toBe(kind);
  });

  it("refuses input in blocked, read-only and NeuralGTR's own windows, and screenshots only over blocked ones", () => {
    const rows: [ReturnType<typeof app>, boolean, string | null, string | null][] = [
      // app, own, input refusal contains, screenshot refusal contains
      [app("TextEdit", "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit"), false, null, null],
      [app("NeuralGTR", "/Applications/NeuralGTR.app/Contents/MacOS/NeuralGTR"), true, "NeuralGTR's own window", null],
      [app("1Password", "/Applications/1Password.app/Contents/MacOS/1Password"), false, "holds passwords", "no screenshot"],
      [app("Terminal", "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal"), false, "run_terminal", null],
      [app("System Settings", "/System/Applications/System Settings.app/Contents/MacOS/System Settings"), false, "Ask the user", null],
    ];
    for (const [a, own, input, shot] of rows) {
      const i = refusal(a, "input", own);
      const s = refusal(a, "screenshot", own);
      if (input) expect(i).toContain(input);
      else expect(i).toBeNull();
      if (shot) expect(s).toContain(shot);
      else expect(s).toBeNull();
    }
  });

  it("keeps approvals by program path, or by name when the path is unknown", () => {
    expect(appKey(app("TextEdit", "/x/TextEdit"))).toBe("/x/TextEdit");
    expect(appKey(app("Gedit"))).toBe("name:gedit");
  });
});

describe("the other NeuralGTR app", () => {
  // Both desktop apps can be installed at once: each has to know the other by what the system says of it.
  it.each([
    ["NeuralGTR", "/Applications/NeuralGTR.app/Contents/MacOS/NeuralGTR"],
    ["NeuralGTR Native", "/Applications/NeuralGTR Native.app/Contents/MacOS/neuralgtr-native"],
    ["NeuralGTR Native (copy)", "/Users/me/Applications/NeuralGTR Native (copy).app/"],
    ["Renamed", "/Applications/Renamed.app/Contents/MacOS/neuralgtr-native"],
    ["NeuralGTR", "C:\\Users\\me\\AppData\\Local\\NeuralGTR\\app-0.2.0\\NeuralGTR.exe"],
    ["neuralgtr-native", "C:\\Users\\me\\AppData\\Local\\Programs\\NeuralGTR Native\\neuralgtr-native.exe"],
    ["NeuralGTR", "/opt/NeuralGTR/NeuralGTR"],
    ["", "/tmp/.mount_x/neuralgtr-native-plain"],
    ["com.neuralgtr.native", ""],
  ])("knows %s at %s: no input, not opened", (name, path) => {
    expect(isNeuralGtr({ name, path })).toBe(true);
    expect(refusal(app(name, path), "input", false)).toContain("NeuralGTR's own window");
    expect(openRefusal({ name, path }, false)).toContain("NeuralGTR itself");
  });

  it.each([
    ["TextEdit", "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit"],
    ["Code", "/home/me/neuralgtr/code"],
    ["Notes on NeuralGTR", ""],
    ["NeuralGTRees", ""],
  ])("takes %s at %s for another app", (name, path) => {
    expect(isNeuralGtr({ name, path })).toBe(false);
  });
});

describe("the session", () => {
  const run = (events: ScreenEvent[], from: ScreenPhase = { kind: "off" }) => events.reduce(transition, from);

  it("starts, remembers approved apps once, pauses and resumes, and forgets everything on stop", () => {
    const s = run([{ type: "start" }, { type: "approve", app: "/a" }, { type: "approve", app: "/a" }, { type: "pause" }]);
    expect(s).toEqual({ kind: "on", paused: true, apps: ["/a"] });
    expect(isPaused(s)).toBe(true);
    expect(isPaused(transition(s, { type: "resume" }))).toBe(false);
    const stopped = transition(s, { type: "stop" });
    expect(isOn(stopped)).toBe(false);
    // A new start asks about every app again.
    expect(approved(transition(stopped, { type: "start" }), "/a")).toBe(false);
  });

  it("ignores events that don't apply", () => {
    const off: ScreenPhase = { kind: "off" };
    for (const e of [{ type: "approve", app: "/a" }, { type: "pause" }, { type: "resume" }] as ScreenEvent[]) expect(transition(off, e)).toBe(off);
    const on = run([{ type: "start" }, { type: "approve", app: "/a" }]);
    expect(transition(on, { type: "start" })).toBe(on);
    expect(transition(on, { type: "approve", app: "/a" })).toBe(on);
  });
});

describe("the tools' arguments", () => {
  it.each([
    ["screen_screenshot", {}, { kind: "screenshot", display: null }],
    ["screen_screenshot", { display: 1 }, { kind: "screenshot", display: 1 }],
    ["screen_click", { x: 10, y: 20 }, { kind: "click", x: 10, y: 20, button: "left", count: 1 }],
    ["screen_click", { x: "10", y: "20", button: "right", clicks: 2 }, { kind: "click", x: 10, y: 20, button: "right", count: 2 }],
    ["screen_scroll", { x: 1, y: 2, direction: "down" }, { kind: "scroll", x: 1, y: 2, dx: 0, dy: 3 }],
    ["screen_scroll", { x: 1, y: 2, direction: "left", amount: 5 }, { kind: "scroll", x: 1, y: 2, dx: -5, dy: 0 }],
    ["screen_type", { text: "hi\n" }, { kind: "type", text: "hi\n" }],
    ["screen_key", { keys: " cmd+s " }, { kind: "key", keys: "cmd+s" }],
  ])("%s %j", (name, args, want) => {
    expect(parseScreenCall(name, args)).toEqual(want);
  });

  it.each([
    ["screen_screenshot", { display: -1 }, "display"],
    ["screen_click", { x: -1, y: 2 }, "x must"],
    ["screen_click", { x: 1 }, "y must"],
    ["screen_click", { x: 1, y: 2, button: "back" }, "button"],
    ["screen_click", { x: 1, y: 2, clicks: 5 }, "clicks"],
    ["screen_scroll", { x: 1, y: 2, direction: "sideways" }, "direction"],
    ["screen_scroll", { x: 1, y: 2, direction: "up", amount: 50 }, "amount"],
    ["screen_type", { text: "" }, "text must"],
    ["screen_type", { text: "a".repeat(2001) }, "too long"],
    ["screen_key", { keys: "" }, "keys must"],
    ["screen_drag", {}, "Unknown tool"],
  ])("refuses %s %j", (name, args, msg) => {
    expect(() => parseScreenCall(name, args as Record<string, unknown>)).toThrow(msg);
  });

  it("asks about each action in words the user can check (Wayland)", () => {
    expect(actionQuestion({ kind: "type", text: "rm -rf" }).message).toBe("Let it type: rm -rf?");
    expect(actionQuestion({ kind: "click", x: 0, y: 0, button: "left", count: 2 }).message).toBe("Let it double-click where the cursor points?");
  });
});

describe("screenshots and points", () => {
  it("scales a wide screen down to 1600 px and keeps a small one", () => {
    expect(shotSize({ x: 0, y: 0, width: 3200, height: 1800 })).toEqual({ width: 1600, height: 900 });
    expect(shotSize({ x: 0, y: 0, width: 1440, height: 900 })).toEqual({ width: 1440, height: 900 });
  });

  it("maps a point in the picture to the screen it shows, on a second screen too", () => {
    const shot = { displayId: 2, bounds: { x: -1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 1, width: 1600, height: 900 };
    expect(toScreen(shot, 800, 450)).toEqual({ global: { x: -960, y: 540 }, local: { x: 960, y: 540 }, fraction: { x: 0.5, y: 0.5 } });
    expect(() => toScreen(shot, 1600, 10)).toThrow("outside the last screenshot");
    expect(() => toScreen(shot, 10, 900)).toThrow("outside the last screenshot");
  });
});

describe("background app control's rules", () => {
  const w = (pid: number, name: string, window: number, title: string, path = ""): AppWindow => ({ pid, name, path, window, title, x: 0, y: 0, width: 800, height: 600 });
  const open = [w(1, "Notes", 11, "Shopping"), w(2, "Microsoft Excel", 21, "Budget.xlsx"), w(1, "Notes", 12, "Ideas"), w(3, "Microsoft Word", 31, "Letter"), w(4, "Code", 41, "x", "/Applications/Visual Studio Code.app/Contents/MacOS/Electron")];

  it("finds the app the model named: exactly, then by start, then by part; one app or an error that lists them", () => {
    // (name, windows found, or the error)
    const cases: [string, number[] | string][] = [
      ["notes", [11, 12]],
      ["Notes.app", [11, 12]],
      ["excel", [21]],
      ["Visual Studio Code", [41]],
      ["code", [41]],
      ["microsoft", '"microsoft" matches 2 apps'],
      ["Mail", "Open apps: Notes, Microsoft Excel, Microsoft Word, Code."],
    ];
    for (const [name, want] of cases) {
      if (typeof want === "string") expect(() => findApp(open, name), name).toThrow(want);
      else expect(findApp(open, name).map((x) => x.window), name).toEqual(want);
    }
    expect(pickWindow(findApp(open, "notes"), null).window).toBe(11);
    expect(pickWindow(findApp(open, "notes"), "idea").window).toBe(12);
    expect(() => pickWindow(findApp(open, "notes"), "todo")).toThrow('Its windows: "Shopping", "Ideas"');
  });

  it("checks the app tools' arguments with the screen tools' rules", () => {
    const ok: [string, Record<string, unknown>, AppAction][] = [
      ["app_list", {}, { kind: "list" }],
      ["app_open", { app: " TextEdit " }, { kind: "open", app: "TextEdit" }],
      ["app_screenshot", { app: " Notes " }, { kind: "screenshot", app: "Notes", window: null }],
      ["app_screenshot", { app: "Notes", window: "Ideas" }, { kind: "screenshot", app: "Notes", window: "Ideas" }],
      ["app_click", { app: "Notes", x: 3, y: "4", clicks: 2 }, { kind: "click", app: "Notes", x: 3, y: 4, button: "left", count: 2 }],
      ["app_scroll", { app: "Notes", x: 1, y: 1, direction: "up" }, { kind: "scroll", app: "Notes", x: 1, y: 1, dx: 0, dy: -3 }],
      ["app_type", { app: "Notes", text: "hi" }, { kind: "type", app: "Notes", text: "hi" }],
      ["app_key", { app: "Notes", keys: "cmd+s" }, { kind: "key", app: "Notes", keys: "cmd+s" }],
    ];
    for (const [name, args, want] of ok) expect(parseAppCall(name, args), name).toEqual(want);
    const bad: [string, Record<string, unknown>, string][] = [
      ["app_click", { x: 1, y: 1 }, "app must be"],
      ["app_click", { app: "Notes", x: -1, y: 1 }, "x must be"],
      ["app_type", { app: "Notes", text: "x".repeat(2001) }, "too long"],
      ["app_key", { app: "Notes", keys: "" }, "keys must be"],
      ["app_drag", { app: "Notes" }, "Unknown tool"],
      ["app_open", {}, "app must be"],
    ];
    for (const [name, args, why] of bad) expect(() => parseAppCall(name, args), name).toThrow(why);
  });

  it("turns a point in the app's picture into a place in its window", () => {
    const shot = { pid: 1, window: 11, width: 800, height: 600 };
    expect(toWindow(shot, 400, 150)).toEqual({ fx: 0.5, fy: 0.25 });
    expect(toWindow(shot, 0, 0)).toEqual({ fx: 0, fy: 0 });
    expect(() => toWindow(shot, 800, 1)).toThrow("outside the last app_screenshot");
  });
});

describe("opening apps", () => {
  const entry = (body: string) => `[Desktop Entry]\n${body}\n\n[Desktop Action new-window]\nName=New Window\nExec=other --new\n`;

  it("reads a .desktop entry's name and program, and skips what isn't a shown application", () => {
    // (entry, the app found or null)
    const cases: [string, Partial<InstalledApp> | null][] = [
      [entry("Type=Application\nName=Text Editor\nName[de]=Texteditor\nExec=gnome-text-editor %U"), { name: "Text Editor", path: "gnome-text-editor" }],
      [entry('Type=Application\nName=Bitwarden\nExec=env BAMF=1 GDK_BACKEND=x11 "/opt/Bitwarden/bitwarden" %U'), { name: "Bitwarden", path: "/opt/Bitwarden/bitwarden" }],
      [entry("Type=Application\nName=Hidden thing\nNoDisplay=true\nExec=x"), null],
      [entry("Type=Application\nName=Gone\nHidden=true\nExec=x"), null],
      [entry("Type=Link\nName=A link\nURL=https://example.com"), null],
      ["Name=No group\nType=Application", null],
    ];
    for (const [text, want] of cases) {
      const got = parseDesktopEntry(text, "/usr/share/applications/x.desktop");
      if (want === null) expect(got, text).toBeNull();
      else expect(got, text).toEqual({ ...want, launch: "/usr/share/applications/x.desktop" });
    }
  });

  it("finds the installed app the model named, or says why not", () => {
    const app = (name: string, path = ""): InstalledApp => ({ name, path, launch: `/x/${name}` });
    const apps = [app("TextEdit", "/System/Applications/TextEdit.app/"), app("Microsoft Excel"), app("Microsoft Word"), app("Notes"), app("Notes Helper")];
    // (name, the app found, or the error)
    const cases: [string, { found: string } | { error: string }][] = [
      ["textedit", { found: "TextEdit" }],
      ["TextEdit.app", { found: "TextEdit" }],
      ["excel", { found: "Microsoft Excel" }],
      ["notes", { found: "Notes" }],
      ["microsoft", { error: '"microsoft" matches 2 apps: Microsoft Excel, Microsoft Word' }],
      ["Pages", { error: 'No app called "Pages" is installed' }],
      ["edit", { error: 'No app called "edit" is installed' }],
    ];
    for (const [name, want] of cases) {
      if ("error" in want) expect(() => findInstalled(apps, name), name).toThrow(want.error);
      else expect(findInstalled(apps, name).name, name).toBe(want.found);
    }
  });

  it("never opens password managers, terminals, system settings or NeuralGTR itself", () => {
    // (app, own, the refusal or null)
    const cases: [{ name: string; path: string }, boolean, string | null][] = [
      [{ name: "TextEdit", path: "/System/Applications/TextEdit.app/" }, false, null],
      [{ name: "Text Editor", path: "gnome-text-editor" }, false, null],
      [{ name: "1Password 7", path: "/Applications/1Password 7.app/" }, false, "holds passwords"],
      [{ name: "Vault", path: "/opt/Bitwarden/bitwarden" }, false, "holds passwords"],
      [{ name: "Terminal", path: "/System/Applications/Utilities/Terminal.app/" }, false, "use run_terminal"],
      [{ name: "Windows PowerShell", path: "C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\PowerShell.lnk" }, false, "use run_terminal"],
      [{ name: "System Settings", path: "/System/Applications/System Settings.app/" }, false, "read-only"],
      [{ name: "NeuralGTR", path: "/Applications/NeuralGTR.app/" }, true, "NeuralGTR itself"],
    ];
    for (const [app, own, want] of cases) {
      const got = openRefusal(app, own);
      if (want === null) expect(got, app.name).toBeNull();
      else expect(got, app.name).toContain(want);
    }
  });
});
