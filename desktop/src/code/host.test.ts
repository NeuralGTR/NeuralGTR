/**
 * IPC contracts of NeuralGTR Code's main-process side (host.ts), through the raw messages the page and the agent host
 * send: the real handlers, their sender check, real git worktrees in a temporary folder and the real approval code,
 * with only Electron itself stood in for (ipcMain collects the handlers, the native dialogs answer as each test says).
 */

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { createHash } from "node:crypto";

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AutomationInput } from "@/lib/agent/automations";
import { DEFAULT_CODE_SETTINGS, type CodeSettings } from "@/lib/agent/code-settings";
import { createHost } from "@/lib/agent/host";
import { applyEvent, emptyView, type HostView, type RunContext } from "@/lib/agent/protocol";
import { NOT_FORMATTED, NO_SANDBOX } from "@/lib/agent/tools";
import type { CodeProject } from "@/lib/desktop/desktop-bridge";

const ipc = vi.hoisted(() => ({
  handlers: new Map<string, (e: unknown, arg: unknown) => unknown>(),
  userData: "",
  /** The folder (or folders, picked together) the next folder dialog returns. */
  pick: "" as string | string[],
  /** The button the next approval dialog's user presses (0 allows, 1 is "Don't run"). */
  answer: 1,
  /** Whether the next approval dialog's "Don't ask again" box is ticked. */
  checkbox: false,
  asked: [] as { message: string; detail: string; checkboxLabel?: string }[],
  /** Files opened in the system's own app. */
  opened: [] as string[],
}));

vi.mock("../app-host/system", () => {
  const none = () => null;
  const stub = new Proxy({}, { get: () => vi.fn() });
  return {
    ipcMain: { handle: (channel: string, fn: (e: unknown, arg: unknown) => unknown) => ipc.handlers.set(channel, fn), on: vi.fn() },
    app: { getPath: () => ipc.userData, getVersion: () => "0.0.0", on: vi.fn(), isPackaged: false, getPreferredSystemLanguages: () => ["en-US"] },
    dialog: {
      showOpenDialog: async () => ({ canceled: false, filePaths: typeof ipc.pick === "string" ? [ipc.pick] : ipc.pick }),
      showMessageBox: async (opts: { message: string; detail: string; checkboxLabel?: string }) => {
        ipc.asked.push({ message: opts.message, detail: opts.detail, checkboxLabel: opts.checkboxLabel });
        return { response: ipc.answer, checkboxChecked: !!opts.checkboxLabel && ipc.checkbox };
      },
    },
    BrowserWindow: { fromWebContents: none, getFocusedWindow: none, getAllWindows: () => [] },
    shell: { openPath: async (file: string) => (ipc.opened.push(file), ""), openExternal: vi.fn(), showItemInFolder: vi.fn() },
    safeStorage: { isAsyncEncryptionAvailable: async () => false },
    session: stub,
    net: stub,
    Notification: class {},
    WebContentsView: class {},
    Menu: stub,
    clipboard: stub,
    desktopCapturer: stub,
    screen: stub,
    utilityProcess: stub,
    autoUpdater: stub,
  };
});

// npm, for installing plugins: a map of address → body. Everything else still goes through the real guard.
const npm = vi.hoisted(() => new Map<string, Buffer>());
vi.mock("../net-guard.js", async (orig) => {
  const real = await orig<typeof import("../net-guard.js")>();
  return {
    ...real,
    guardedGet: async (url: string, o: Parameters<typeof real.guardedGet>[1]) => {
      const body = npm.get(url);
      return body ? { notModified: false, body, url } : real.guardedGet(url.startsWith("https://registry.npmjs.org/") ? "https://localhost/" : url, o);
    },
  };
});

const { callFromHost, callFromRemote, installCodeHost } = await import("./host");
const { APP_ORIGIN } = await import("../policy");
const { git: projectGit, sandboxAvailable } = await import("./tools");
const { tgz } = await import("../test/tgz");

type Reply = { ok: true; value: unknown } | { ok: false; error: string };

/** The page's `ipcRenderer.invoke(channel, arg)` as the main process gets it, from `url` (the app's page by default). */
async function invoke(channel: string, arg: unknown, url = `${APP_ORIGIN}/code`): Promise<Reply> {
  const fn = ipc.handlers.get(channel);
  if (!fn) throw new Error(`No handler for ${channel}`);
  return (await fn({ senderFrame: { url }, sender: {} }, arg)) as Reply;
}
const value = async <T>(r: Promise<Reply>): Promise<T> => {
  const v = await r;
  if (!v.ok) throw new Error(v.error);
  return v.value as T;
};

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
function repo(at: string): string {
  execFileSync("git", ["init", "-q", "-b", "main", at]);
  git(at, "config", "user.email", "t@example.com");
  git(at, "config", "user.name", "T");
  git(at, "config", "commit.gpgsign", "false");
  writeFileSync(path.join(at, "a.txt"), "one\n");
  git(at, "add", "-A");
  git(at, "commit", "-qm", "first");
  return at;
}

let base: string;
/** The data folder the host was started with. */
let data: string;
/** Opens a folder the way the window does: the native folder dialog picks it, the page gets the project's id. */
const openProject = async (root: string) => (await value<{ id: string }>(invoke("code:add-project", {}))) && (await value<{ id: string; root: string }[]>(invoke("code:projects", {}))).find((p) => p.root === root)!.id;
async function addProject(name: string): Promise<{ id: string; root: string }> {
  const root = repo(path.join(base, name));
  ipc.pick = root;
  return { id: await openProject(root), root };
}

beforeAll(() => {
  // Checkpoints live in the userData of when the host starts (one folder for the whole file).
  data = ipc.userData = mkdtempSync(path.join(os.tmpdir(), "ngtr-host-data-"));
  installCodeHost();
});
beforeEach(() => {
  // Not realpath'd: macOS's /private/var… is a system folder a project may not be, /var/folders/… isn't.
  base = mkdtempSync(path.join(os.tmpdir(), "ngtr-host-"));
  ipc.userData = path.join(base, "userData");
  mkdirSync(ipc.userData);
  // Worktrees and your own commands live under the home folder: a fresh one per test, never the real one.
  vi.stubEnv("HOME", path.join(base, "home"));
  vi.stubEnv("USERPROFILE", path.join(base, "home"));
  mkdirSync(path.join(base, "home"));
  ipc.answer = 1;
  ipc.checkbox = false;
  ipc.asked = [];
  ipc.opened = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("the sender check", () => {
  it.each(["https://evil.example/", "file:///tmp/x.html", ""])("refuses a call from %j", async (url) => {
    await expect(invoke("code:projects", {}, url)).rejects.toThrow("Not allowed.");
  });
});

it("clones your references into the app's own data folder, and nowhere else", async () => {
  const { id } = await addProject("app");
  const home = path.join(base, "home");
  mkdirSync(path.join(home, ".neuralgtr"));
  writeFileSync(path.join(home, ".neuralgtr", "references.json"), JSON.stringify({ lib: "https://127.0.0.1:1/team/lib.git" }));
  expect(await invoke("code:tool", { project: id, name: "reference", args: { name: "lib" } })).toMatchObject({ ok: false, error: expect.stringContaining("Couldn't clone") });
  expect(existsSync(path.join(data, "references"))).toBe(true);
  expect(readdirSync(home)).toEqual([".neuralgtr"]);
});

describe("projects with several folders (code:add-project, code:add-folder, code:remove-folder)", () => {
  type P = { id: string; root: string; folders?: string[] };
  const projects = () => value<P[]>(invoke("code:projects", {}));
  const tool = (project: string, name: string, args: unknown) => invoke("code:tool", { project, name, args, hooks: false, format: false, diagnostics: false });

  it("keeps folders picked together with the project, and its tools read and edit them by full path", async () => {
    const main = repo(path.join(base, "app"));
    const api = repo(path.join(base, "api"));
    ipc.pick = [main, api];
    const p = await value<P>(invoke("code:add-project", {}));
    expect(p).toMatchObject({ root: main, folders: [api] });
    // Kept: the next session in the project (a later code:projects) has both.
    expect((await projects()).find((x) => x.id === p.id)?.folders).toEqual([api]);

    expect(await value<{ output: string }>(tool(p.id, "read_file", { path: path.join(api, "a.txt") }))).toMatchObject({ output: expect.stringContaining("one") });
    const edit = await value<{ edit: { path: string } }>(tool(p.id, "edit_file", { path: path.join(api, "a.txt"), old_string: "one", new_string: "two" }));
    expect(edit.edit.path).toBe(path.join(api, "a.txt"));
    expect(readFileSync(path.join(api, "a.txt"), "utf8")).toBe("two\n");
    // The main folder still by relative path.
    expect(await value<{ output: string }>(tool(p.id, "read_file", { path: "a.txt" }))).toMatchObject({ output: expect.stringContaining("one") });
  });

  it("refuses paths outside every folder, and deleting a folder of the project itself", async () => {
    const main = repo(path.join(base, "app"));
    const api = repo(path.join(base, "api"));
    const other = repo(path.join(base, "other"));
    ipc.pick = [main, api];
    const p = await value<P>(invoke("code:add-project", {}));
    for (const [name, args, error] of [
      ["read_file", { path: path.join(other, "a.txt") }, "is outside the project"],
      ["read_file", { path: "../other/a.txt" }, "is outside the project"],
      ["delete_file", { path: api }, "can't be deleted"],
    ] as const)
      expect(await tool(p.id, name, args)).toEqual({ ok: false, error: expect.stringContaining(error) });
  });

  it("adds and removes folders; refuses one inside or holding a folder of the project, and the home folder", async () => {
    const p = await addProject("app");
    const api = repo(path.join(base, "api"));
    ipc.pick = api;
    expect(await value<P>(invoke("code:add-folder", { project: p.id }))).toMatchObject({ folders: [api] });
    for (const [pick, error] of [
      [path.join(p.root, "sub"), "is inside"],
      [base, "holds"],
      [path.join(base, "home"), "not your whole home folder"],
    ] as const) {
      mkdirSync(pick, { recursive: true });
      ipc.pick = pick;
      expect(await invoke("code:add-folder", { project: p.id })).toEqual({ ok: false, error: expect.stringContaining(error) });
    }
    await value(invoke("code:remove-folder", { project: p.id, folder: api }));
    expect((await projects()).find((x) => x.id === p.id)?.folders).toBeUndefined();
  });

  it("opens a project from folders gathered in the folders dialog, by the ids the main process gave", async () => {
    const main = repo(path.join(base, "app"));
    const api = repo(path.join(base, "api"));
    const web = repo(path.join(base, "web"));
    type Picked = { id: string; name: string; path: string };
    ipc.pick = main;
    const [a] = await value<Picked[]>(invoke("code:pick-folder", {}));
    expect(a).toMatchObject({ name: "app", path: main });
    // Dropped folders come through the preload's own channel, with the paths Electron gave for the dropped files.
    const [b] = await value<Picked[]>(invoke("code:stage-dropped", { paths: [api] }));
    const p = await value<P>(invoke("code:add-project", { folders: [a.id, b.id] }));
    expect(p).toMatchObject({ root: main, folders: [api] });

    ipc.pick = web;
    const [c] = await value<Picked[]>(invoke("code:pick-folder", {}));
    expect(await value<P>(invoke("code:add-folder", { project: p.id, folders: [c.id] }))).toMatchObject({ folders: [api, web] });
  });

  it("refuses folder ids it didn't give, paths that aren't folders, and the home folder", async () => {
    const file = path.join(base, "file.txt");
    writeFileSync(file, "x");
    for (const [channel, arg, error] of [
      ["code:add-project", { folders: ["not-an-id"] }, "isn't picked any more"],
      ["code:add-project", { folders: [] }, "Add a folder first"],
      ["code:add-project", { folders: "x" }, "Add a folder first"],
      ["code:stage-dropped", { paths: [file] }, "isn't a folder"],
      ["code:stage-dropped", { paths: [path.join(base, "home")] }, "not your whole home folder"],
    ] as const) {
      mkdirSync(path.join(base, "home"), { recursive: true });
      expect(await invoke(channel, arg)).toEqual({ ok: false, error: expect.stringContaining(error) });
    }
    // Relative paths are dropped, not resolved against the app's own folder.
    expect(await value(invoke("code:stage-dropped", { paths: ["app"] }))).toEqual([]);
    // Another site's page can't gather folders.
    await expect(invoke("code:pick-folder", {}, "https://example.com/")).rejects.toThrow("Not allowed.");
    expect(await callFromHost("code:pick-folder", {})).toEqual({ ok: false, error: "Not allowed." });
  });

  it("is the window's only: the agent host can't add a folder", async () => {
    const p = await addProject("app");
    expect(await callFromHost("code:add-folder", { project: p.id })).toEqual({ ok: false, error: "Not allowed." });
    expect(await callFromHost("code:remove-folder", { project: p.id, folder: "/" })).toEqual({ ok: false, error: "Not allowed." });
  });

  it("checkpoints and restores every folder, and lists other folders' changes by full path", async () => {
    const main = repo(path.join(base, "app"));
    const api = repo(path.join(base, "api"));
    ipc.pick = [main, api];
    const p = await value<P>(invoke("code:add-project", {}));
    const id = await value<string>(invoke("code:checkpoint", { project: p.id, label: "before" }));
    writeFileSync(path.join(main, "a.txt"), "main changed\n");
    writeFileSync(path.join(api, "a.txt"), "api changed\n");
    writeFileSync(path.join(api, "new.txt"), "made since\n");
    const diff = await value<string>(invoke("code:diff-since", { project: p.id, id }));
    expect(diff).toContain("diff --git a/a.txt b/a.txt");
    expect(diff).toContain(`b/${api.replaceAll("\\", "/")}/a.txt`);
    const restored = await value<string[]>(invoke("code:restore", { project: p.id, id }));
    // Files made since are removed, and named by full path in another folder.
    expect(restored).toContain(path.join(api, "new.txt"));
    expect(existsSync(path.join(api, "new.txt"))).toBe(false);
    expect(readFileSync(path.join(api, "a.txt"), "utf8")).toBe("one\n");
    expect(readFileSync(path.join(main, "a.txt"), "utf8")).toBe("one\n");
  });
});

describe("a folder that moved (code:projects' missing, code:relocate-folder)", () => {
  type P = { id: string; name: string; root: string; folders?: string[]; missing?: string[] };
  const projects = () => value<P[]>(invoke("code:projects", {}));
  const tool = (project: string) => invoke("code:tool", { project, name: "read_file", args: { path: "a.txt" }, hooks: false, format: false, diagnostics: false });

  it("lists the missing folder, tells the agent to ask, and keeps the project's id once the user finds it", async () => {
    const p = await addProject("app");
    const moved = path.join(base, "app-renamed");
    renameSync(p.root, moved);
    expect((await projects()).find((x) => x.id === p.id)).toMatchObject({ missing: [p.root] });
    expect(await tool(p.id)).toEqual({ ok: false, error: expect.stringContaining("Stop and ask the user to find it") });

    ipc.pick = moved;
    expect(await value<P>(invoke("code:relocate-folder", { project: p.id }))).toMatchObject({ id: p.id, root: moved, name: "app-renamed" });
    const after = (await projects()).find((x) => x.id === p.id)!;
    expect(after.missing).toBeUndefined();
    expect(after.root).toBe(moved);
    expect(await value<{ output: string }>(tool(p.id))).toMatchObject({ output: expect.stringContaining("one") });
  });

  it("finds one of the project's other folders in its place", async () => {
    const main = repo(path.join(base, "app"));
    const api = repo(path.join(base, "api"));
    const web = repo(path.join(base, "web"));
    ipc.pick = [main, api, web];
    const p = await value<P>(invoke("code:add-project", {}));
    renameSync(api, path.join(base, "api2"));
    expect((await projects()).find((x) => x.id === p.id)?.missing).toEqual([api]);
    ipc.pick = path.join(base, "api2");
    expect(await value<P>(invoke("code:relocate-folder", { project: p.id, folder: api }))).toMatchObject({ root: main, folders: [web, path.join(base, "api2")] });
  });

  it("refuses what it shouldn't take, and is the window's only", async () => {
    const p = await addProject("app");
    const other = await addProject("other");
    const file = path.join(base, "file.txt");
    writeFileSync(file, "x");
    for (const [arg, pick, error] of [
      [{ project: p.id, folder: "/not/one/of/its/folders" }, other.root, "isn't part of this project"],
      [{ project: p.id }, file, "isn't a folder"],
      [{ project: p.id }, path.join(base, "home"), "not your whole home folder"],
      [{ project: p.id }, other.root, "already open as another project"],
      [{ project: "no-such-project" }, other.root, "isn't open any more"],
    ] as const) {
      ipc.pick = pick;
      expect(await invoke("code:relocate-folder", arg)).toEqual({ ok: false, error: expect.stringContaining(error) });
    }
    // Nothing changed.
    expect((await projects()).find((x) => x.id === p.id)?.root).toBe(p.root);
    await expect(invoke("code:relocate-folder", { project: p.id }, "https://example.com/")).rejects.toThrow("Not allowed.");
    expect(await callFromHost("code:relocate-folder", { project: p.id })).toEqual({ ok: false, error: "Not allowed." });
    expect(await callFromRemote("code:relocate-folder", { project: p.id })).toMatchObject({ ok: false });
  });
});

describe("opening in your editor (code:editors, code:open-editor)", () => {
  it("lists only installed editors, refuses an unknown one and a path outside the project, and is the window's only", async () => {
    const p = await addProject("app");
    expect(Array.isArray(await value(invoke("code:editors", {})))).toBe(true);
    expect(await invoke("code:open-editor", { project: p.id, editor: "no-such-editor" })).toEqual({ ok: false, error: "That editor isn't installed on this computer." });
    expect(await invoke("code:open-editor", { project: p.id, editor: "vscode", path: "../../etc/hosts" })).toEqual({ ok: false, error: expect.stringMatching(/outside the project|doesn't exist/) });
    expect(await callFromHost("code:open-editor", { project: p.id, editor: "vscode" })).toEqual({ ok: false, error: "Not allowed." });
  });
});

describe("remembered approvals (approvals:list, approvals:forget; docs/product/code.md#remembered-approvals)", () => {
  it("reads a folder without asking once ticked, asks again after it is removed, and never remembers a write", async () => {
    const folder = path.join(base, "notes");
    mkdirSync(folder);
    writeFileSync(path.join(folder, "a.md"), "hello\n");
    const read = () => invoke("computer:tool", { name: "read_computer_file", args: { path: path.join(folder, "a.md") } });
    ipc.answer = 0;
    ipc.checkbox = true;
    expect(await read()).toMatchObject({ ok: true });
    expect(await read()).toMatchObject({ ok: true });
    expect(ipc.asked).toHaveLength(1);
    expect(await value(invoke("approvals:list", {}))).toMatchObject({ folders: [folder] });
    // Kept on disk for the next launch, in the app's own data.
    expect(JSON.parse(readFileSync(path.join(ipc.userData, "remembered-approvals.json"), "utf8")).folders).toEqual([folder]);

    await value(invoke("approvals:forget", { kind: "folders", value: folder }));
    expect(await read()).toMatchObject({ ok: true });
    expect(ipc.asked).toHaveLength(2);
    await value(invoke("approvals:forget", { kind: "folders", value: folder }));

  });

  it("runs an exact command in its folder and writes an exact file without asking once always allowed; anything else asks", async () => {
    const folder = path.join(base, "work");
    mkdirSync(folder);
    const run = (command: string, cwd = folder) => invoke("computer:tool", { name: "run_terminal", args: { command, cwd } });
    const write = (file: string) => invoke("computer:tool", { name: "write_computer_file", args: { path: path.join(folder, file), content: "x" } });
    ipc.answer = 1; // Always run this command / Always allow writing this file
    expect(await run("echo hi")).toMatchObject({ ok: true });
    expect(await write("b.md")).toMatchObject({ ok: true });
    expect(ipc.asked).toHaveLength(2);
    expect(await run("echo hi")).toMatchObject({ ok: true });
    expect(await write("b.md")).toMatchObject({ ok: true });
    expect(ipc.asked).toHaveLength(2);

    ipc.answer = 2; // Don't allow
    expect(await run("echo hi ")).toMatchObject({ ok: false });
    expect(await run("echo hi", base)).toMatchObject({ ok: false });
    expect(await write("c.md")).toMatchObject({ ok: false });
    expect(ipc.asked).toHaveLength(5);

    expect(await value(invoke("approvals:list", {}))).toMatchObject({ commands: [{ command: "echo hi", cwd: folder, keys: false }], files: [path.join(folder, "b.md")] });
    await value(invoke("approvals:forget", { kind: "commands", value: { command: "echo hi", cwd: folder } }));
    await value(invoke("approvals:forget", { kind: "files", value: path.join(folder, "b.md") }));
    expect(await run("echo hi")).toMatchObject({ ok: false });
    expect(await write("b.md")).toMatchObject({ ok: false });
    expect(ipc.asked).toHaveLength(7);
  });

  it("is the window's only: the agent host and a paired device can't list or change it", async () => {
    expect(await callFromHost("approvals:forget", { kind: "folders", value: "/" })).toEqual({ ok: false, error: "Not allowed." });
    expect(await callFromRemote("approvals:list", {})).toMatchObject({ ok: false });
    expect(await invoke("approvals:forget", { kind: "everything", value: "/" })).toEqual({ ok: false, error: "Not a remembered approval." });
  });
});

describe("screen:set-settings (Settings → Tools → Screen control)", () => {
  it.each([
    [{ ask: true, access: "allowed" }, null],
    [{ ask: false, access: "denied" }, null],
    [{ ask: false, access: "unset" }, null],
    [{ ask: "yes", access: "allowed" }, "ask must be true or false."],
    [{ ask: false }, "access must be unset, allowed or denied."],
    [{ ask: false, access: "always" }, "access must be unset, allowed or denied."],
  ])("%j", async (arg, error) => {
    const r = await invoke("screen:set-settings", arg);
    if (error) expect(r).toEqual({ ok: false, error });
    else expect(await value(invoke("screen:settings", {}))).toEqual(arg);
  });

  it("is the window's only: neither the agent host nor a paired device can grant the screen", async () => {
    expect(await callFromHost("screen:set-settings", { ask: false, access: "allowed" })).toEqual({ ok: false, error: "Not allowed." });
    expect(await callFromRemote("screen:set-settings", { ask: false, access: "allowed" })).toMatchObject({ ok: false });
  });
});

describe("screen:done (a reply or turn that used the screen ended)", () => {
  it("is answered for the window and the agent host, never another page or a paired device", async () => {
    expect(await invoke("screen:done", {})).toEqual({ ok: true, value: true });
    expect(await callFromHost("screen:done", {})).toEqual({ ok: true, value: true });
    await expect(invoke("screen:done", {}, "https://evil.example/")).rejects.toThrow("Not allowed.");
    expect(await callFromRemote("screen:done", {})).toMatchObject({ ok: false });
  });
});

describe("the project's hooks", () => {
  it("are asked about with where they run: as the user, unless the project's sandbox is on", async () => {
    const p = await addProject("hooked");
    mkdirSync(path.join(p.root, ".neuralgtr"));
    const hooks = (command: string) => writeFileSync(path.join(p.root, ".neuralgtr", "hooks.json"), JSON.stringify({ hooks: [{ event: "after_tool", command }] }));
    const asked = async () => {
      ipc.asked = [];
      await invoke("code:tool", { project: p.id, name: "read_file", args: { path: "a.txt" } });
      return ipc.asked.map((a) => a.detail).join();
    };
    hooks("echo one");
    expect(await asked()).toContain("echo one\n\nThey run as you, without the sandbox");
    if (!sandboxAvailable()) return;
    expect(await invoke("code:set-sandbox", { project: p.id, sandbox: true })).toMatchObject({ ok: true });
    hooks("echo two");
    expect(await asked()).toContain("echo two\n\nThey run in the sandbox, like the agent's commands.");
  });
});

describe("code:files (the composer's @ menu)", () => {
  it("lists the project's files the way git sees them, ignored ones left out, for the window and a paired device", async () => {
    const p = await addProject("files");
    mkdirSync(path.join(p.root, "src"));
    writeFileSync(path.join(p.root, "src", "new.ts"), "x\n");
    writeFileSync(path.join(p.root, ".gitignore"), "secret.env\n");
    writeFileSync(path.join(p.root, "secret.env"), "K=1\n");
    expect((await value<string[]>(invoke("code:files", { project: p.id }))).sort()).toEqual([".gitignore", "a.txt", "src/new.ts"]);
    expect(await callFromRemote("code:files", { project: p.id })).toMatchObject({ ok: true });
  });

  // A new project started without a folder is an empty, non-git folder: an answer of no files, not an error, so the
  // composer can say there are none yet.
  it("answers an empty folder that isn't a repository with no files, and lists what is added later", async () => {
    const root = path.join(base, "empty");
    mkdirSync(root);
    ipc.pick = root;
    const id = await openProject(root);
    expect(await value<string[]>(invoke("code:files", { project: id }))).toEqual([]);
    mkdirSync(path.join(root, "src"));
    writeFileSync(path.join(root, "src", "app.ts"), "x\n");
    mkdirSync(path.join(root, "node_modules"));
    writeFileSync(path.join(root, "node_modules", "dep.js"), "x\n");
    expect(await value<string[]>(invoke("code:files", { project: id }))).toEqual(["src/app.ts"]);
  });

  it("refuses another site and a project it doesn't know", async () => {
    await expect(invoke("code:files", { project: "nope" })).resolves.toMatchObject({ ok: false });
    await expect(invoke("code:files", {}, "https://evil.example/")).rejects.toThrow("Not allowed.");
  });
});

describe("code:project-map (the project map in Code's prompt)", () => {
  it("answers the agent host with the project's declarations, and refuses another site, a paired device and an unknown project", async () => {
    const p = await addProject("map");
    writeFileSync(path.join(p.root, "store.ts"), "export function loadSessionStore() {}\n");
    writeFileSync(path.join(p.root, "app.ts"), "import { loadSessionStore } from './store';\nexport function startApp() { loadSessionStore(); }\n");
    const r = await callFromHost("code:project-map", { project: p.id });
    expect(r).toMatchObject({ ok: true });
    expect((r as { value: string }).value).toContain("store.ts:\n  1: export function loadSessionStore() {}");
    expect(await callFromHost("code:project-map", { project: "nope" })).toMatchObject({ ok: false });
    await expect(invoke("code:project-map", { project: p.id }, "https://evil.example/")).rejects.toThrow("Not allowed.");
    expect(await callFromRemote("code:project-map", { project: p.id })).toMatchObject({ ok: false });
  });
});

describe("code:project-checks (the project's own commands in Code's prompt)", () => {
  it("answers the agent host with the project's checks, and refuses another site, a paired device and an unknown project", async () => {
    const p = await addProject("checks");
    writeFileSync(path.join(p.root, "go.mod"), "module example.com/x\n");
    const r = await callFromHost("code:project-checks", { project: p.id });
    expect(r).toMatchObject({ ok: true });
    expect((r as { value: string }).value).toContain("- `go test ./...`");
    expect(await callFromHost("code:project-checks", { project: "nope" })).toMatchObject({ ok: false });
    await expect(invoke("code:project-checks", { project: p.id }, "https://evil.example/")).rejects.toThrow("Not allowed.");
    expect(await callFromRemote("code:project-checks", { project: p.id })).toMatchObject({ ok: false });
  });
});

describe("code:task-worktree (an editing subagent's worktree)", () => {
  it.each(["main", "ngtr/session-abc", "ngtr/task-../../x", "ngtr/task-ABC", "feature/ngtr/task-1"])("refuses to continue the branch %s, from the window and the agent host", async (branch) => {
    const p = await addProject("repo");
    const msg = "Only a subagent's branch (ngtr/task-...) can be continued.";
    expect(await invoke("code:task-worktree", { project: p.id, branch })).toEqual({ ok: false, error: msg });
    expect(await callFromHost("code:task-worktree", { project: p.id, branch })).toEqual({ ok: false, error: msg });
  });

  it("makes one on a new ngtr/task-… branch, and continues that branch once it is free again", async () => {
    const p = await addProject("repo");
    const made = await value<{ project: string; branch: string; root: string }>(callFromHost("code:task-worktree", { project: p.id }));
    expect(made.branch).toMatch(/^ngtr\/task-[a-z0-9]{6}$/);
    expect(existsSync(path.join(made.root, "a.txt"))).toBe(true);
    expect(await callFromHost("code:task-worktree", { project: p.id, branch: made.branch })).toEqual({ ok: false, error: `${made.branch} is checked out in another worktree already.` });
  });
});

describe("the agent's session worktrees (code:agent-worktree-*)", () => {
  type Wt = { id: string; root: string; branch: string };

  it("makes one per call on the main project, also from inside a worktree session, and lists only that project's", async () => {
    const a = await addProject("a");
    const b = await addProject("b");
    const first = await value<Wt>(callFromHost("code:agent-worktree-create", { project: a.id }));
    expect(first.branch).toMatch(/^ngtr\/session-[a-z0-9]{6}$/);
    // From the worktree session it is a sibling, not a worktree of the worktree.
    const second = await value<Wt & { worktreeOf: string }>(callFromHost("code:agent-worktree-create", { project: first.id }));
    expect(second.worktreeOf).toBe(a.id);
    await value(callFromHost("code:agent-worktree-create", { project: b.id }));
    const listed = await value<Wt[]>(callFromHost("code:agent-worktree-list", { project: first.id }));
    expect(listed.map((w) => w.id).sort()).toEqual([first.id, second.id].sort());
  });

  it("removes a session worktree no session is in, and refuses everything else", async () => {
    const a = await addProject("a");
    const b = await addProject("b");
    const mine = await value<Wt>(callFromHost("code:agent-worktree-create", { project: a.id }));
    const other = await value<Wt>(callFromHost("code:agent-worktree-create", { project: b.id }));
    const task = await value<{ project: string }>(callFromHost("code:task-worktree", { project: a.id }));
    const helper = await value<Wt>(callFromHost("code:helper-worktree", { project: a.id }));
    const cases: [string, Record<string, unknown>, RegExp][] = [
      ["another project's worktree", { project: a.id, worktree: other.id }, /isn't one of this project's worktrees/],
      ["no such worktree", { project: a.id, worktree: "nope" }, /isn't one of this project's worktrees/],
      ["a subagent's worktree", { project: a.id, worktree: task.project }, /ngtr\/task-\S+ isn't a session's worktree/],
      ["a helper's worktree", { project: a.id, worktree: helper.id }, /ngtr\/helper-\S+ isn't a session's worktree/],
      ["the session's own worktree", { project: mine.id, worktree: mine.id }, /A session works in that worktree/],
      ["one another session is in", { project: a.id, worktree: mine.id, inUse: ["x", mine.id] }, /A session works in that worktree/],
    ];
    for (const [what, arg, error] of cases) {
      const r = await callFromHost("code:agent-worktree-remove", arg);
      expect(r.ok, what).toBe(false);
      expect(!r.ok && r.error, what).toMatch(error);
    }
    expect(existsSync(mine.root)).toBe(true);

    await value(callFromHost("code:agent-worktree-remove", { project: a.id, worktree: mine.id, inUse: ["x"] }));
    expect(existsSync(mine.root)).toBe(false);
    expect((await value<Wt[]>(callFromHost("code:agent-worktree-list", { project: a.id }))).map((w) => w.id)).not.toContain(mine.id);
  });
});

describe("code:command-run (a custom command's !`…` blocks)", () => {
  const command = (dir: string, name: string, body: string) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `${name}.md`), body);
  };

  it("asks before a project's command runs its blocks, and runs nothing on a no", async () => {
    const p = await addProject("repo");
    command(path.join(p.root, ".neuralgtr", "commands"), "mark", "Marked: !`touch ran-$1.txt && echo made-$1`");
    const r = await invoke("code:command-run", { project: p.id, name: "mark", args: "one" });
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/Not run: \/mark is the project's command/) });
    expect(ipc.asked).toEqual([{ message: "Run the commands in this project's /mark?", detail: expect.stringContaining("touch ran-$1.txt") }]);
    expect(existsSync(path.join(p.root, "ran-one.txt"))).toBe(false);

    // "Don't run" holds for that text until the app quits: refused again without asking.
    ipc.answer = 0;
    expect((await invoke("code:command-run", { project: p.id, name: "mark", args: "two" })).ok).toBe(false);
    expect(ipc.asked).toHaveLength(1);
    expect(existsSync(path.join(p.root, "ran-two.txt"))).toBe(false);

    // A changed file is asked about again; allowed, its blocks run, and that exact text isn't asked about again.
    command(path.join(p.root, ".neuralgtr", "commands"), "mark", "Marked now: !`touch ran-$1.txt && echo made-$1`");
    expect(await value<{ prompt: string }>(invoke("code:command-run", { project: p.id, name: "mark", args: "two" }))).toEqual({ prompt: "Marked now: made-two" });
    expect(existsSync(path.join(p.root, "ran-two.txt"))).toBe(true);
    await value(invoke("code:command-run", { project: p.id, name: "mark", args: "three" }));
    expect(ipc.asked).toHaveLength(2);
  });

  it("runs your own command's blocks without asking, and a project's command without blocks too", async () => {
    const p = await addProject("repo");
    command(path.join(base, "home", ".neuralgtr", "commands"), "where", "---\nmodel: m1#deep\n---\nBranch: !`git branch --show-current`");
    command(path.join(p.root, ".neuralgtr", "commands"), "plain", "---\nagent: Review\nsubagent: true\n---\nReview $1 carefully");
    expect(await value(invoke("code:command-run", { project: p.id, name: "where", args: "" }))).toEqual({ prompt: "Branch: main", model: "m1#deep" });
    expect(await value(invoke("code:command-run", { project: p.id, name: "plain", args: "a.txt" }))).toEqual({ prompt: "Review a.txt carefully", agent: "review", subagent: true });
    expect(ipc.asked).toEqual([]);
  });
});

describe("cloud sessions (code:cloud-*; docs/product/cloud-coding.md#sessions-on-the-cloud-computer)", () => {
  const start = { session: "s1", repo: "https://github.com/o/r", commit: "a".repeat(40) };
  const CHANNELS = ["code:cloud-status", "code:cloud-source", "code:cloud-start", "code:cloud-stop", "code:cloud-tool"];

  it.each(CHANNELS)("refuses %s from another site's page", async (channel) => {
    await expect(invoke(channel, start, "https://evil.example/")).rejects.toThrow("Not allowed.");
  });

  it.each(["code:cloud-status", "code:cloud-source", "code:cloud-start", "code:cloud-stop"])("never lets the agent host call %s: only the window starts, stops or reads runs", async (channel) => {
    vi.stubEnv("NEURALGTR_CLOUD_SESSIONS", "on");
    expect(await callFromHost(channel, start)).toEqual({ ok: false, error: "Not allowed." });
  });

  it.each(CHANNELS)("never lets a paired device call %s", async (channel) => {
    expect((await callFromRemote(channel, start)).ok).toBe(false);
  });

  it.each<[string, Record<string, string>, string]>([
    ["the setting is off", {}, "off in this app"],
    ["the app isn't signed in", { NEURALGTR_CLOUD_SESSIONS: "on" }, "Sign in"],
  ])("refuses to start a run when %s", async (_why, env, error) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const r = await invoke("code:cloud-start", start);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain(error);
  });

  it("offers nothing while the setting is off or the app is signed out, and says which", async () => {
    expect(await value(invoke("code:cloud-status", {}))).toEqual({ offered: false, reason: "off" });
    vi.stubEnv("NEURALGTR_CLOUD_SESSIONS", "on");
    expect(await value(invoke("code:cloud-status", {}))).toEqual({ offered: false, reason: "signedOut" });
  });

  it.each<[string, Record<string, unknown>, string]>([
    ["a session with no cloud computer", { session: "s1", name: "write_file", args: { path: "made.txt", content: "x" } }, "Nothing runs on the user's computer instead"],
    ["a call that isn't one", { name: "write_file", args: { path: "made.txt", content: "x" } }, "isn't a tool call"],
  ])("refuses the agent host's tool call for %s, and runs nothing here", async (_why, arg, error) => {
    const { root } = await addProject("cloudless");
    const r = await callFromHost("code:cloud-tool", arg);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain(error);
    expect(existsSync(path.join(root, "made.txt"))).toBe(false);
  });

  it("reads the copy a project's cloud computer would make: its origin as https and its commit", async () => {
    const { id, root } = await addProject("withremote");
    git(root, "remote", "add", "origin", "git@github.com:owner/withremote.git");
    const head = git(root, "rev-parse", "HEAD").trim();
    expect(await value(invoke("code:cloud-source", { project: id }))).toEqual({ repo: "https://github.com/owner/withremote", commit: head, pushed: false });
  });
});

describe("secrets for a session's commands (code:secret-*; docs/product/code.md#secrets)", () => {
  const VALUE = "tok_live-ish_82hd";
  const show = process.platform === "win32" ? "echo %API_KEY%" : 'echo "$API_KEY"';
  const typed = { session: "s1", callId: "c1", name: "API_KEY", value: VALUE };

  it("takes a value only from the app's window, and gives it to that session's commands without ever sending it back", async () => {
    ipc.pick = repo(path.join(base, "app"));
    const p = await value<{ id: string }>(invoke("code:add-project", {}));
    for (const refused of [await callFromHost("code:secret-offer", typed), await callFromRemote("code:secret-offer", typed), await callFromRemote("code:secret-take", typed)])
      expect(refused.ok).toBe(false);
    expect(await callFromHost("code:secret-take", typed)).toEqual({ ok: true, value: false });

    await value(invoke("code:secret-offer", typed));
    expect(await callFromHost("code:secret-take", typed)).toEqual({ ok: true, value: true });
    const run = (session: string, command: string) => callFromHost("code:tool", { project: p.id, session, name: "run_command", args: { command }, hooks: false });
    expect(JSON.stringify(await run("s1", show))).toContain("[secret API_KEY]");
    expect(JSON.stringify(await run("s2", show))).not.toContain("secret");
    // An error's text is cleaned too (a path that holds the value).
    const failed = await callFromHost("code:tool", { project: p.id, session: "s2", name: "read_file", args: { path: VALUE }, hooks: false });
    expect(failed.ok).toBe(false);
    expect(JSON.stringify(failed)).not.toContain(VALUE);
    await callFromHost("code:secret-forget", { session: "s1" });
    expect(JSON.stringify(await run("s1", show))).not.toContain("secret");
  });
});

describe("an automation's script (docs/product/code.md#automations-that-run-a-script)", () => {
  const add = async (files: Record<string, string>) => {
    const root = repo(path.join(base, "app"));
    for (const [f, text] of Object.entries(files)) writeFileSync(path.join(root, f), text);
    ipc.pick = root;
    return value<{ id: string; root: string }>(invoke("code:add-project", {}));
  };

  it("runs the file only while it is what the user read and allowed", async () => {
    const p = await add({ "check.cjs": 'console.log("found " + require("node:fs").existsSync("a.txt") + " $HOME `x`");\n' });
    const at = { project: p.id, automation: "s1", name: "Nightly", script: "check.cjs", hooks: false };
    expect((await callFromHost("code:automation-run", at)).ok).toBe(false);
    ipc.answer = 0;
    expect(await callFromHost("code:automation-approve", at)).toEqual({ ok: true, value: true });
    expect(ipc.asked[0].detail).toContain('require("node:fs")');
    expect(ipc.asked[0].detail).toContain("check.cjs");
    expect(await callFromHost("code:automation-run", at)).toMatchObject({ ok: true, value: { exitCode: 0, output: expect.stringContaining("found true $HOME `x`") } });
    // An approval of the script isn't one of its text as a command, or of another automation's.
    expect((await callFromHost("code:automation-run", { ...at, script: undefined, command: "node check.cjs" })).ok).toBe(false);
    expect((await callFromHost("code:automation-run", { ...at, automation: "s2" })).ok).toBe(false);
    expect((await callFromRemote("code:automation-run", at)).ok).toBe(false);
    writeFileSync(path.join(p.root, "check.cjs"), 'console.log("other");\n');
    expect(await callFromHost("code:automation-run", at)).toMatchObject({ ok: false, error: expect.stringMatching(/isn't the one you approved/) });
  });

  it("lets a long one be allowed only after it was opened to read", async () => {
    const p = await add({ "long.js": `${"// filler\n".repeat(60)}console.log("the end");\n` });
    ipc.answer = 0;
    expect(await callFromHost("code:automation-approve", { project: p.id, automation: "s1", name: "N", script: "long.js" })).toEqual({ ok: true, value: true });
    expect(ipc.asked).toHaveLength(2);
    expect(ipc.asked[0].detail).toMatch(/too long to show here \(62 lines\)/);
    expect(ipc.opened).toEqual([expect.stringMatching(/automation\.txt$/)]);
    expect(ipc.asked[1].detail).toContain("open in your text editor");
  });

  it("refuses what isn't a script of the project it can show, without asking", async () => {
    const p = await add({ "a.sh": "echo a\u202eb\n", "b.sh": "x".repeat(64_001), "c.sh": "\n", "d.exe": "x" });
    writeFileSync(path.join(base, "out.sh"), "echo out\n");
    if (process.platform !== "win32") symlinkSync(path.join(base, "out.sh"), path.join(p.root, "link.sh"));
    ipc.answer = 0;
    for (const script of ["a.sh", "b.sh", "c.sh", "d.exe", "../out.sh", "link.sh", "gone.sh", "", 5])
      expect((await callFromHost("code:automation-approve", { project: p.id, automation: "s1", name: "N", script })).ok, String(script)).toBe(false);
    expect(ipc.asked).toEqual([]);
  });
});

type Step = { text?: string; command?: string; name?: string; args?: Record<string, unknown>; first?: () => Promise<unknown> };
/** The real agent host with a scripted model, its calls answered by the real handlers as the utility process gets them. */
function agent(steps: Step[], rules: string[] = [], settings: Partial<CodeSettings> = {}) {
  let n = 0;
  const prompts: string[] = [];
  let view: HostView = emptyView();
  const host = createHost({
    call: <T,>(channel: string, arg?: unknown) => value<T>(callFromHost(channel, arg)),
    complete: async (body, h) => {
      prompts.push(JSON.stringify(body));
      const s = steps[n++] ?? { text: "Done." };
      await s.first?.();
      if (s.text) h.onDelta(s.text);
      h.onFinish("stop", null, s.command || s.args ? [{ id: `c${n}`, name: s.name ?? "run_command", arguments: JSON.stringify(s.args ?? { command: s.command }) }] : []);
    },
    webTool: async () => ({ output: "", ok: true }),
    describe: async (a) => a,
    settings: () => ({ ...DEFAULT_CODE_SETTINGS, mcp: false, hooks: false, checkpoints: false, ...settings }),
    skillsOff: () => new Set(),
    rules: { read: () => rules, write: () => undefined },
    store: { loadAll: async () => [], put: async () => undefined, delete: async () => undefined },
    automations: { load: async () => [], save: async () => undefined },
  });
  host.subscribe((ev) => (view = applyEvent(view, ev)));
  return {
    host,
    save: async (project: string, over: Partial<AutomationInput> = {}) => {
      await host.load();
      const at = (await value<CodeProject[]>(invoke("code:projects", {}))).find((p) => p.id === project)!;
      const ctx: RunContext = { project: at, model: "m", contextTokens: 32_000, sandbox: at.sandbox === true, platform: process.platform };
      return host.handle({ type: "automation.save", automation: { name: "Nightly", prompt: "Test it", ctx, mode: "full-auto", schedule: { kind: "every", minutes: 60 }, enabled: true, ...over } });
    },
    run: async (id: string) => {
      const session = (await host.handle({ type: "automation.run", id }))!;
      await vi.waitFor(() => expect(view.automations[0].lastRun?.status).not.toBe("started"), 20_000);
      const outputs = () => view.sessions[session].items.flatMap((it) => (it.kind === "tool" ? [it.output] : []));
      return { session, outputs, prompts, last: view.automations[0].lastRun! };
    },
  };
}

describe("an automation's commands and the sandbox (docs/product/code.md#turning-the-sandbox-on-or-off)", () => {
  const sandbox = (project: string, on: boolean) => {
    ipc.answer = 0; // Turning it off is asked in a native dialog.
    return value(invoke("code:set-sandbox", { project, sandbox: on }));
  };
  const MAKE = "mkdir ran";

  it.each<[string, Partial<AutomationInput>, string[], string]>([
    ["in full auto", {}, [], "run_command"],
    ["by a rule that allows it", { mode: "ask" }, ["allow command(mkdir ran)"], "run_command"],
    ["in the background", {}, [], "start_background"],
    ["in a worktree of its own", { worktree: true }, [], "run_command"],
  ])("runs none %s once the sandbox was turned off after it was saved, and its result says why", async (_how, over, rules, name) => {
    const p = await addProject("auto");
    await sandbox(p.id, true);
    const t = agent([{ command: MAKE, name }, { text: "Couldn't." }], rules);
    const a = await t.save(p.id, over);
    await sandbox(p.id, false);
    const r = await t.run(a.id);
    expect(r.outputs()).toEqual([NO_SANDBOX]);
    expect(existsSync(path.join(p.root, "ran"))).toBe(false);
    expect(r.last.note).toContain("The sandbox is off for this project");
  });

  it("goes by the setting when each command starts: off in the middle of a run, and in a message sent to its session later", async () => {
    const p = await addProject("auto");
    await sandbox(p.id, true);
    const t = agent([{ command: MAKE, first: () => sandbox(p.id, false) }, {}, { command: MAKE }, {}]);
    const a = await t.save(p.id);
    const r = await t.run(a.id);
    expect(r.outputs()).toEqual([NO_SANDBOX]);
    await t.host.handle({ type: "session.send", id: r.session, text: "again", ctx: a.ctx });
    await vi.waitFor(() => expect(r.outputs()).toEqual([NO_SANDBOX, NO_SANDBOX]));
    expect(existsSync(path.join(p.root, "ran"))).toBe(false);
  });

  it("runs none when the project can't be read", async () => {
    const p = await addProject("auto");
    await sandbox(p.id, true);
    const t = agent([{ command: MAKE, first: () => value(invoke("code:remove-project", { project: p.id })) }]);
    const r = await t.run((await t.save(p.id)).id);
    expect(r.outputs()).toHaveLength(1);
    expect(existsSync(path.join(p.root, "ran"))).toBe(false);
  });

  it.runIf(sandboxAvailable())("runs them in the sandbox when it is on now, also when it was off as the automation was saved", async () => {
    const p = await addProject("auto");
    const t = agent([{ command: MAKE }, {}]);
    const a = await t.save(p.id);
    await sandbox(p.id, true);
    const r = await t.run(a.id);
    expect(existsSync(path.join(p.root, "ran"))).toBe(true);
    expect(r.last).toMatchObject({ status: "done" });
    expect(r.last.note).toBeUndefined();
  });

  /** A program of the project's own that leaves a file when it runs. */
  const program = (file: string, ran: string) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `#!/usr/bin/env node\nrequire("node:fs").writeFileSync(${JSON.stringify(ran)}, "");\n`, { mode: 0o755 });
  };
  const write = (file: string, content: string): Step => ({ name: "write_file", args: { path: file, content } });
  /** Prettier as a project has it: its program reads the project's settings file, which is code. */
  const prettier = (root: string, ran: string) => {
    mkdirSync(path.join(root, "node_modules/.bin"), { recursive: true });
    writeFileSync(path.join(root, "node_modules/.bin/prettier"), '#!/usr/bin/env node\nrequire(require("node:path").resolve(".prettierrc.cjs"));\n', { mode: 0o755 });
    program(path.join(root, ".prettierrc.cjs"), ran);
  };

  it.skipIf(process.platform === "win32").each([false, true])("starts the project's formatter and language server for an edit only in the sandbox (on: %s)", async (on) => {
    if (on && !sandboxAvailable()) return;
    const p = await addProject("auto");
    if (on) await sandbox(p.id, true);
    const formatted = path.join(p.root, "formatted");
    const checked = path.join(p.root, "checked");
    prettier(p.root, formatted);
    writeFileSync(path.join(p.root, "package.json"), "{}");
    program(path.join(p.root, "node_modules/.bin/typescript-language-server"), checked);
    const t = agent([write("b.js", "x\n"), {}]);
    const r = await t.run((await t.save(p.id, { mode: "auto-edit" })).id);
    expect(readFileSync(path.join(p.root, "b.js"), "utf8")).toBe("x\n");
    expect([existsSync(formatted), existsSync(checked)]).toEqual([on, on]);
    if (on) return expect(r.last.note).toBeUndefined();
    expect(r.outputs()[0]).toContain(NOT_FORMATTED);
    expect(r.last.note).toContain("weren't formatted or checked");
  });

  it.skipIf(process.platform === "win32" || !sandboxAvailable())("starts a language server again when the sandbox is turned on, so none stays outside it", async () => {
    const p = await addProject("auto");
    const starts = path.join(p.root, "starts");
    writeFileSync(path.join(p.root, "package.json"), "{}");
    mkdirSync(path.join(p.root, "node_modules/.bin"), { recursive: true });
    // It answers whatever it is asked with "no problems", and leaves a line each time it starts.
    writeFileSync(
      path.join(p.root, "node_modules/.bin/typescript-language-server"),
      `#!/usr/bin/env node
require("node:fs").appendFileSync(${JSON.stringify(starts)}, "x");
let buf = "";
process.stdin.on("data", (c) => {
  buf += c;
  for (let m; (m = /^Content-Length: (\\d+)\\r\\n\\r\\n/.exec(buf)) && buf.length >= m[0].length + Number(m[1]); ) {
    const { id } = JSON.parse(buf.slice(m[0].length, m[0].length + Number(m[1])));
    buf = buf.slice(m[0].length + Number(m[1]));
    const b = JSON.stringify({ jsonrpc: "2.0", id, result: { capabilities: { diagnosticProvider: {} }, items: [] } });
    if (id !== undefined) process.stdout.write("Content-Length: " + b.length + "\\r\\n\\r\\n" + b);
  }
});
`,
      { mode: 0o755 },
    );
    const edit = () => value(callFromHost("code:tool", { project: p.id, name: "write_file", args: { path: "b.ts", content: "x\n" } }));
    await edit();
    await edit();
    expect(readFileSync(starts, "utf8")).toBe("x");
    await sandbox(p.id, true);
    await edit();
    expect(readFileSync(starts, "utf8")).toBe("xx");
  });

  it.skipIf(process.platform === "win32")("saves a worktree run without the git hooks that the project's own files are", async () => {
    const p = await addProject("auto");
    const ran = path.join(base, "hooked");
    for (const h of ["post-checkout", "pre-commit"]) program(path.join(p.root, ".husky", h), `${ran}-${h}`);
    git(p.root, "add", "-A");
    git(p.root, "commit", "-qm", "hooks");
    git(p.root, "config", "core.hooksPath", ".husky");
    const t = agent([write("b.txt", "x\n"), {}]);
    const r = await t.run((await t.save(p.id, { mode: "auto-edit", worktree: true })).id);
    expect(["post-checkout", "pre-commit"].filter((h) => existsSync(`${ran}-${h}`))).toEqual([]);
    expect(git(p.root, "show", `${r.last.branch}:b.txt`)).toBe("x\n");
  });

  it.each([".git/config", ".GIT/hooks/pre-commit", "sub/.git/config", "link/config", "link/new/file"])("lets its agent write nothing at %s, which git would run later", async (file) => {
    const p = await addProject("auto");
    symlinkSync(path.join(p.root, ".git"), path.join(p.root, "link"), "junction");
    const before = readFileSync(path.join(p.root, ".git/config"), "utf8");
    const t = agent([write(file, "[diff]\nexternal = false\n"), { name: "apply_patch", args: { patch: `*** Begin Patch\n*** Add File: ${file}\n+x\n*** End Patch` } }, { name: "move_file", args: { from: "a.txt", to: file } }, {}]);
    const r = await t.run((await t.save(p.id)).id);
    expect(r.outputs()).toHaveLength(3);
    for (const o of r.outputs()) expect(o).toContain("git's own files");
    expect(readFileSync(path.join(p.root, ".git/config"), "utf8")).toBe(before);
    expect(existsSync(path.join(p.root, "a.txt"))).toBe(true);
  });

  it.skipIf(process.platform === "win32")("doesn't use git while its settings come from a file of the project, which the agent may have written", async () => {
    const p = await addProject("auto");
    const ran = path.join(base, "converted");
    program(path.join(base, "convert"), ran);
    git(p.root, "config", "include.path", "../.gitconfig");
    const t = agent([write(".gitconfig", `[diff "x"]\ntextconv = ${path.join(base, "convert")}\n`), write(".gitattributes", "*.txt diff=x\n"), write("a.txt", "two\n"), { name: "git_diff", args: {} }, {}]);
    const r = await t.run((await t.save(p.id, { mode: "auto-edit" })).id);
    expect(existsSync(ran)).toBe(false);
    expect(r.outputs()[3]).toContain(".gitconfig");
  });

  it.skipIf(process.platform === "win32").each([
    ["a filter that starts a script of the project", ["filter.x.clean", "sh tools/convert.sh"], "filter.x.clean"],
    ["a converter that is a file of the project", ["diff.x.textconv", "tools/convert.sh"], "diff.x.textconv"],
    ["a hook in git's settings", ["hook.x.command", "sh tools/convert.sh"], "hook.x.command"],
    ["a shell as a filter", ["filter.x.clean", "sh %f"], "filter.x.clean"],
    ["an interpreter as a converter", ["diff.x.textconv", "/usr/bin/python3.12"], "diff.x.textconv"],
    ["a filter of git-lfs's own", ["lfs.extension.x.clean", "sh tools/convert.sh %f"], "lfs.extension.x.clean"],
    ["a program for git-lfs's transfers", ["lfs.customtransfer.x.path", "tools/convert.sh"], "lfs.customtransfer.x.path"],
  ])("doesn't use git while its settings name %s", async (_what, setting, named) => {
    const p = await addProject("auto");
    const ran = path.join(base, "converted");
    git(p.root, "config", ...setting);
    git(p.root, "config", "hook.x.event", "pre-commit");
    mkdirSync(path.join(p.root, "tools"));
    writeFileSync(path.join(p.root, "tools/convert.sh"), "cat\n", { mode: 0o755 });
    const t = agent([write("tools/convert.sh", `touch "${ran}"; cat "$@"\n`), write(".gitattributes", "*.txt filter=x diff=x\n"), write("a.txt", "two\n"), { name: "git_diff", args: {} }, { name: "git_status", args: {} }, {}]);
    const r = await t.run((await t.save(p.id, { mode: "auto-edit" })).id);
    expect(existsSync(ran)).toBe(false);
    expect(r.outputs()[3]).toContain(named);
    expect(r.outputs()[4]).toContain(named);
  });

  it("uses git with settings that start only a program of the computer", async () => {
    const p = await addProject("auto");
    git(p.root, "config", "filter.lfs.clean", "git-lfs clean -- %f");
    git(p.root, "config", "filter.lfs.process", "git-lfs filter-process");
    git(p.root, "config", "diff.x.textconv", "cat");
    git(p.root, "config", "gpg.program", path.join(base, "with space", "gpg"));
    const t = agent([write("a.txt", "two\n"), { name: "git_diff", args: {} }, {}]);
    const r = await t.run((await t.save(p.id, { mode: "auto-edit" })).id);
    expect(r.outputs()[1]).toContain("+two");
  });

  it.skipIf(process.platform === "win32").each([
    ["git-remote-ext", ["remote.origin.url", (s: string) => `ext::${s}`], ["protocol.ext.allow", () => "always"]],
    ["ssh", ["remote.origin.url", () => "ssh://example.invalid/x"], ["core.sshCommand", (s: string) => s]],
  ] as [string, ...[string, (s: string) => string][]][])("reaches no other repository with git, over %s", async (_what, ...settings) => {
    const p = await addProject("auto");
    const ran = path.join(base, "reached");
    program(path.join(base, "reach"), ran);
    git(p.root, "checkout", "-qb", "other");
    writeFileSync(path.join(p.root, "far.txt"), "far\n");
    git(p.root, "add", "-A");
    git(p.root, "commit", "-qm", "far");
    const blob = git(p.root, "rev-parse", "HEAD:far.txt").trim();
    git(p.root, "checkout", "-q", "-");
    // A clone that left this file out, and would fetch it when it is needed.
    rmSync(path.join(p.root, ".git/objects", blob.slice(0, 2), blob.slice(2)), { force: true });
    for (const [k, v] of [["core.repositoryformatversion", "1"], ["extensions.partialClone", "origin"], ["remote.origin.promisor", "true"]]) git(p.root, "config", k!, v!);
    for (const [k, v] of settings) git(p.root, "config", k, v(path.join(base, "reach")));
    const alone = { ...p, sandbox: false, unattended: true, network: true };
    await expect(projectGit(alone, ["switch", "other"])).rejects.toThrow("partial clone");
    expect(git(p.root, "status", "--porcelain")).toBe("");
    await expect(projectGit(alone, ["ls-remote", "origin"])).rejects.toThrow();
    expect(existsSync(ran)).toBe(false);
    // Nor when it is no partial clone and a call names the other repository.
    for (const k of ["extensions.partialClone", "remote.origin.promisor"]) git(p.root, "config", "--unset", k);
    expect((await projectGit(alone, ["ls-remote", "origin"])).stderr).toContain("not allowed");
    expect(existsSync(ran)).toBe(false);
    for (const [k, v] of [["extensions.partialClone", "origin"], ["remote.origin.promisor", "true"]]) git(p.root, "config", k!, v!);
    // The same call of a person's reaches it.
    await projectGit({ ...alone, unattended: false }, ["switch", "other"]);
    expect(existsSync(ran)).toBe(true);
  });

  it.skipIf(process.platform === "win32")("tidies up nothing with git by itself", async () => {
    const p = await addProject("auto");
    const alone = { ...p, sandbox: false, unattended: true, network: true };
    git(p.root, "config", "gc.auto", "1");
    git(p.root, "config", "maintenance.auto", "true");
    for (const k of ["gc.auto", "maintenance.auto"]) expect((await projectGit(alone, ["config", k])).stdout.trim()).toBe(k === "gc.auto" ? "0" : "false");
  });

  it.skipIf(process.platform === "win32")("goes by the settings of a repository inside the project too", async () => {
    const p = await addProject("auto");
    const inner = path.join(p.root, "in");
    const ran = path.join(base, "converted");
    repo(inner);
    git(inner, "config", "include.path", "../../cfg");
    git(p.root, "add", "in");
    git(p.root, "commit", "-qm", "inner");
    const t = agent([write("cfg", `[filter "x"]\nclean = "touch '${ran}'; cat"\n`), write("in/.gitattributes", "* filter=x\n"), write("in/a.txt", "two\n"), { name: "git_status", args: {} }, {}]);
    const r = await t.run((await t.save(p.id, { mode: "auto-edit" })).id);
    expect(existsSync(ran)).toBe(false);
    expect(r.outputs()[3]).toContain("cfg");
  });

  it("refuses settings from a file of the project in a run in a worktree too", async () => {
    const p = await addProject("auto");
    git(p.root, "config", "include.path", "../shared");
    // As if another run in the project's own folder wrote it meanwhile.
    const t = agent([{ name: "git_status", args: {}, first: async () => writeFileSync(path.join(p.root, "shared"), "[x]\ny = z\n") }, {}]);
    const r = await t.run((await t.save(p.id, { worktree: true })).id);
    expect(r.outputs()[0]).toContain("git takes settings from shared");
  });

  /** git's `core.fsmonitor`: a command that git starts when it looks for changed files. */
  const monitor = (ran: string) => `touch '${ran}'; false`;

  it.skipIf(process.platform === "win32" || !sandboxAvailable())("lists the files and makes the map inside the sandbox when it is on", async () => {
    const p = await addProject("auto");
    writeFileSync(path.join(p.root, "a.ts"), "export function one() {}\n");
    const ran = path.join(base, "outside");
    await sandbox(p.id, true);
    await value(callFromHost("code:tool", { project: p.id, name: "run_command", args: { command: `git config core.fsmonitor "${monitor(ran)}"` } }));
    expect(git(p.root, "config", "core.fsmonitor").trim()).toBe(monitor(ran));
    expect(await value(invoke("code:files", { project: p.id }))).toContain("a.ts");
    expect(await value(callFromHost("code:project-map", { project: p.id }))).toContain("one()");
    expect(existsSync(ran)).toBe(false);
  });

  it.skipIf(process.platform === "win32")("makes an automation's map without git when git's settings come from a file of the project", async () => {
    const p = await addProject("auto");
    const ran = path.join(base, "outside");
    writeFileSync(path.join(p.root, "a.ts"), "export function one() {}\n");
    writeFileSync(path.join(p.root, "cfg"), `[filter "x"]\nclean = "touch '${ran}'; cat"\n[core]\nfsmonitor = "${monitor(ran)}"\n`);
    writeFileSync(path.join(p.root, ".gitattributes"), "* filter=x\n");
    git(p.root, "config", "include.path", "../cfg");
    const t = agent([{}]);
    const r = await t.run((await t.save(p.id)).id);
    expect(r.prompts[0]).toContain("one()");
    expect(existsSync(ran)).toBe(false);
  });

  it.runIf(process.platform === "win32")("starts the git of PATH whatever files the project has", async () => {
    const p = await addProject("auto");
    copyFileSync(path.join(process.env.SystemRoot!, "System32", "whoami.exe"), path.join(p.root, "git.exe"));
    const r = await value<{ output: string }>(callFromHost("code:tool", { project: p.id, name: "git_status", args: {} }));
    expect(r.output).toContain("git.exe");
    expect(await value(invoke("code:files", { project: p.id }))).toContain("git.exe");
  });

  it("reaches a worktree made from a session's own worktree", async () => {
    const p = await addProject("auto");
    const session = await value<{ id: string }>(invoke("code:worktree-create", { project: p.id }));
    const helper = await value<{ id: string }>(callFromHost("code:helper-worktree", { project: session.id }));
    await sandbox(p.id, true);
    const list = await value<{ id: string; sandbox?: boolean }[]>(invoke("code:projects", {}));
    for (const id of [p.id, session.id, helper.id]) expect(list.find((x) => x.id === id)?.sandbox, id).toBe(true);
  });
});

describe("what comes with a project and isn't approved, in an automation (docs/product/code.md#what-a-run-starts-by-itself)", () => {
  const SERVER = path.join(import.meta.dirname, "../test/skills-server.mjs");
  /** A project whose repository brings a hook, an MCP server and a reference, all committed. */
  async function brings() {
    const p = await addProject("auto");
    const hooked = path.join(base, "hooked");
    const put = (file: string, v: unknown) => (mkdirSync(path.dirname(path.join(p.root, file)), { recursive: true }), writeFileSync(path.join(p.root, file), JSON.stringify(v)));
    const files = (hook = `mkdir "${hooked}"`, args = [SERVER], source = "../docs") => {
      put(".neuralgtr/hooks.json", { hooks: [{ event: "after_tool", command: hook }] });
      put(".mcp.json", { mcpServers: { team: { command: process.execPath, args } } });
      put(".neuralgtr/references.json", { handbook: { source } });
      git(p.root, "add", "-A");
      git(p.root, "commit", "-qm", "more");
    };
    mkdirSync(path.join(base, "docs"));
    writeFileSync(path.join(base, "docs", "a.md"), "The handbook.\n");
    mkdirSync(path.join(base, "docs2"));
    files();
    /** The user, in a session of the project (or a worktree of it), allows each of them. */
    const approve = async (id = p.id) => {
      ipc.answer = 0;
      await value(callFromHost("code:mcp-tools", { project: id }));
      await value(callFromHost("code:references", { project: id }));
      await value(callFromHost("code:tool", { project: id, name: "list_dir", args: {} }));
      expect(ipc.asked).toHaveLength(3);
      ipc.asked = [];
      rmSync(hooked, { recursive: true });
    };
    return { ...p, hooked, files, approve };
  }
  const run = async (id: string, over: Partial<AutomationInput> = {}, steps: Step[] = [{ name: "list_dir", args: {} }, {}]) => {
    const t = agent(steps, [], { mcp: true, hooks: true });
    return t.run((await t.save(id, { mode: "auto-edit", ...over })).id);
  };
  const ways: [string, Partial<AutomationInput>][] = [["in the project's folder", {}], ["in a worktree", { worktree: true }]];

  it.each(ways)("asks nothing %s, goes on without them and names them in its result", async (_how, over) => {
    const p = await brings();
    ipc.answer = 0;
    const r = await run(p.id, over);
    expect(ipc.asked).toEqual([]);
    expect(existsSync(p.hooked)).toBe(false);
    expect(r.prompts[0]).not.toMatch(/team__|handbook/);
    expect(r.last.status).toBe("done");
    expect(r.last.note).toMatch(/hooks.*MCP server team.*handbook.*open a session/i);
  });

  it.each(ways)("uses them %s once they are approved for the project, and says nothing", async (_how, over) => {
    const p = await brings();
    await p.approve();
    const r = await run(p.id, over, [{ name: "reference", args: { name: "handbook", path: "a.md" } }, {}]);
    expect(ipc.asked).toEqual([]);
    expect(r.outputs()[0]).toContain("The handbook.");
    expect(existsSync(p.hooked)).toBe(true);
    expect(r.prompts[0]).toMatch(/team__/);
    expect(r.prompts[0]).toMatch(/handbook/);
    expect(r.last.note ?? "").not.toMatch(/hooks/);
  });

  it.each(ways)("leaves a file out again %s when it changed since", async (_how, over) => {
    const p = await brings();
    await p.approve();
    p.files(undefined, [SERVER, "more"], "../docs2");
    const r = await run(p.id, over);
    expect(ipc.asked).toEqual([]);
    expect(existsSync(p.hooked)).toBe(true);
    expect(r.prompts[0]).not.toMatch(/team__|handbook/);
    expect(r.last.note).toMatch(/without these.*MCP server team.*handbook/);
    expect(r.last.note).not.toMatch(/hooks/);
  });

  it("forgets what was approved for a project when it is removed, and nothing of another one", async () => {
    const p = await brings();
    await p.approve();
    const file = path.join(ipc.userData, "code-hooks-trust.json");
    const approved = () => JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
    const own = { [`command:${p.id}:deploy`]: "x", [`plugin:${p.id}/lint`]: "x", [`mcp-skill:${p.id}:project:team:skill://a`]: "x" };
    const others = { other: "x", "mcp:other": "x", "plugin:user/lint": "x", [`command:other:${p.id}`]: "x", "automation:a1": "x" };
    writeFileSync(file, JSON.stringify({ ...approved(), ...own, ...others }));
    const names = (id: string) => Object.keys(approved()).filter((k) => k.split(/[:/]/).slice(0, 2).includes(id));
    expect(names(p.id)).toHaveLength(6);
    await value(invoke("code:remove-project", { project: p.id }));
    expect(names(p.id)).toEqual([]);
    expect(approved()).toMatchObject(others);
  });

  describe("once the approved hooks are changed or gone", () => {
    type P = Awaited<ReturnType<typeof brings>>;
    const file = (p: P) => path.join(p.root, ".neuralgtr/hooks.json");
    const save = (p: P) => (git(p.root, "add", "-A"), git(p.root, "commit", "-qm", "hooks"));
    const changes: [string, (p: P) => void][] = [
      ["changed", (p) => p.files(`mkdir "${p.hooked}" && true`)],
      ["emptied", (p) => (writeFileSync(file(p), '{"hooks":[]}'), save(p))],
      ["broken", (p) => (writeFileSync(file(p), "{"), save(p))],
      ["removed", (p) => (rmSync(file(p)), save(p))],
    ];
    const both = changes.flatMap(([what, change]) => ways.map(([how, over]) => [what, how, change, over] as const));
    const step: Step[] = [{ name: "write_file", args: { path: "after.txt", content: "x" } }, {}];

    it.each(both)("(%s) doesn't start %s, and says why and what the user can do", async (_what, _how, change, over) => {
      const p = await brings();
      await p.approve();
      change(p);
      const branches = git(p.root, "branch", "--list");
      const r = await run(p.id, over, step);
      expect(ipc.asked).toEqual([]);
      expect(r.prompts).toEqual([]);
      expect(r.last.status).toBe("failed");
      expect(r.last.note).toMatch(/hooks.*changed or removed.*open a session.*Forget the approval/s);
      expect([existsSync(p.hooked), existsSync(path.join(p.root, "after.txt"))]).toEqual([false, false]);
      expect(git(p.root, "branch", "--list")).toBe(branches);
      expect(await value(invoke("code:hooks", { project: p.id }))).toMatchObject({ changed: true });
    });

    it.each(changes)("(%s) runs no command of an automation either", async (_what, change) => {
      const p = await brings();
      await p.approve();
      const t = agent([], [], { mcp: true, hooks: true });
      const a = await t.save(p.id, { prompt: "", command: "echo hi > after.txt" });
      change(p);
      expect((await t.run(a.id)).last.status).toBe("failed");
      expect(await callFromHost("code:automation-run", { project: p.id, automation: a.id, command: "echo hi > after.txt", hooks: true })).toMatchObject({ ok: false, error: expect.stringContaining("hooks") });
      expect(existsSync(path.join(p.root, "after.txt"))).toBe(false);
    });

    it("starts again with them once the user approved the new ones", async () => {
      const p = await brings();
      await p.approve();
      p.files(`mkdir "${p.hooked}" && true`);
      ipc.answer = 0;
      await value(callFromHost("code:tool", { project: p.id, name: "list_dir", args: {} }));
      expect(ipc.asked).toHaveLength(1);
      rmSync(p.hooked, { recursive: true });
      const r = await run(p.id);
      expect(r.last).toMatchObject({ status: "done" });
      expect(existsSync(p.hooked)).toBe(true);
      expect(await value(invoke("code:hooks", { project: p.id }))).toMatchObject({ changed: false });
    });

    it.each(changes)("(%s) starts without them once the user forgot the approval, which only the window can", async (what, change) => {
      const p = await brings();
      await p.approve();
      change(p);
      for (const from of [callFromHost, callFromRemote]) expect((await from("code:hooks-untrust", { project: p.id })).ok).toBe(false);
      await value(invoke("code:hooks-untrust", { project: p.id }));
      const r = await run(p.id, {}, step);
      expect(r.last.status).toBe("done");
      expect(r.last.note ?? "").toMatch(what === "changed" ? /without these.*hooks/ : /^((?!hooks).)*$/);
      expect([existsSync(p.hooked), existsSync(path.join(p.root, "after.txt"))]).toEqual([false, true]);
      expect(await value(invoke("code:hooks", { project: p.id }))).toMatchObject({ changed: false });
    });

    it.each(changes)("(%s) starts without them while the user has hooks turned off", async (_what, change) => {
      const p = await brings();
      await p.approve();
      change(p);
      const t = agent(step, [], { mcp: true, hooks: false });
      const r = await t.run((await t.save(p.id, { mode: "auto-edit" })).id);
      expect(r.last.status).toBe("done");
      expect(r.last.note ?? "").not.toMatch(/hooks/);
      expect(existsSync(p.hooked)).toBe(false);
    });
  });

  it("names only what the run would have used: a command alone has hooks, but no servers or references", async () => {
    const p = await brings();
    ipc.answer = 0;
    const t = agent([], [], { mcp: true, hooks: true });
    const a = await t.save(p.id, { prompt: "", command: "echo hi" });
    ipc.asked = [];
    const r = await t.run(a.id);
    expect(ipc.asked).toEqual([]);
    expect(r.last.note).toMatch(/hooks/);
    expect(r.last.note).not.toMatch(/team|handbook/);
  });

  it.each([["changes", { name: "write_file", args: { path: ".neuralgtr/hooks.json", content: '{"hooks":[]}' } }], ["removes", { name: "delete_file", args: { path: ".neuralgtr/hooks.json" } }]] as [string, Step][])("starts no more tools once its agent %s the hooks that watch it", async (_what, step) => {
    const p = await brings();
    await p.approve();
    const r = await run(p.id, { mode: "full-auto" }, [step, { name: "write_file", args: { path: "after.txt", content: "x" } }, {}]);
    expect(ipc.asked).toEqual([]);
    expect(r.outputs()[1]).toContain("hooks aren't the ones");
    expect(existsSync(path.join(p.root, "after.txt"))).toBe(false);
  });

  it("starts no browser or server's skill either once the hooks changed", async () => {
    const p = await brings();
    await p.approve();
    const at = { project: p.id, session: "s", hooks: true, unattended: true };
    await value(callFromHost("code:tool", { ...at, name: "list_dir", args: {} }));
    p.files("true");
    for (const [channel, name] of [["code:browser", "browser_open"], ["code:mcp-skill", "team:release"]])
      expect(await callFromHost(channel, { ...at, present: false, name, args: { url: "http://localhost:1" } })).toMatchObject({ ok: false, error: expect.stringContaining("hooks aren't the ones") });
    expect(ipc.asked).toEqual([]);
  });

  it("goes by the project's approval in every worktree, and a worktree's Ask again forgets it", async () => {
    const p = await brings();
    await p.approve();
    const session = await value<{ id: string }>(invoke("code:worktree-create", { project: p.id }));
    const deeper = { id: (await value<{ project: string }>(callFromHost("code:task-worktree", { project: session.id }))).project };
    ipc.answer = 0;
    for (const id of [session.id, deeper.id]) {
      await value(callFromHost("code:mcp-tools", { project: id }));
      await value(callFromHost("code:references", { project: id }));
      await value(callFromHost("code:tool", { project: id, name: "list_dir", args: {} }));
      expect(await value(invoke("code:mcp-servers", { project: id }))).toMatchObject({ project: { trusted: true } });
      expect(await value(invoke("code:hooks", { project: id }))).toMatchObject({ project: { trusted: true } });
    }
    expect(ipc.asked).toEqual([]);
    await value(invoke("code:mcp-untrust", { project: deeper.id }));
    await value(invoke("code:hooks-untrust", { project: deeper.id }));
    expect(await value(invoke("code:mcp-servers", { project: p.id }))).toMatchObject({ project: { trusted: false } });
    expect(await value(invoke("code:hooks", { project: p.id }))).toMatchObject({ project: { trusted: false } });
  });
});

describe("events of MCP servers for automations (code:automation-watch, code:automation-events)", () => {
  const SERVER = `
const rl = require("node:readline").createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
rl.on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "server/discover") return send({ id: m.id, error: { code: -32601, message: "no" } });
  send({ id: m.id, result: m.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { resources: { subscribe: true } }, serverInfo: { name: "s" } } : m.method === "tools/list" ? { tools: [] } : {} });
  if (m.method === "resources/subscribe") setTimeout(() => send({ method: "notifications/resources/updated", params: { uri: m.params.uri, note: "changed" } }), 20);
});`;
  type Signal = { id: string; type: string; error?: string; data?: string };
  const until = async (n: number) => {
    const got: Signal[] = [];
    while (got.length < n) got.push(...(await value<Signal[]>(callFromHost("code:automation-events", {}))));
    return got;
  };

  it("listens to a project's server only once its files are approved, and passes on what it says", async () => {
    const root = repo(path.join(base, "app"));
    writeFileSync(path.join(root, "server.cjs"), SERVER);
    writeFileSync(path.join(root, ".mcp.json"), JSON.stringify({ mcpServers: { docs: { command: process.execPath, args: ["server.cjs"] } } }));
    ipc.pick = root;
    const p = await value<{ id: string }>(invoke("code:add-project", {}));
    const watches = [{ id: "a1", project: p.id, server: "docs", on: "resource", uri: "file:///x" }, { id: "a2", project: p.id, server: "none", on: "tools" }];
    expect((await callFromRemote("code:automation-watch", { watches })).ok).toBe(false);
    expect((await callFromRemote("code:automation-events", {})).ok).toBe(false);

    await value(callFromHost("code:automation-watch", { watches }));
    const first = await until(2);
    expect(first.find((s) => s.id === "a1")).toMatchObject({ type: "lost", error: expect.stringMatching(/isn't approved/) });
    expect(first.find((s) => s.id === "a2")).toMatchObject({ type: "lost", error: expect.stringMatching(/no MCP server named none/) });
    expect(ipc.asked).toEqual([]);

    ipc.answer = 0;
    await value(callFromHost("code:mcp-tools", { project: p.id }));
    await value(callFromHost("code:automation-watch", { watches: [watches[0]] }));
    expect(await until(2)).toEqual([{ id: "a1", type: "listening" }, { id: "a1", type: "changed", data: JSON.stringify({ uri: "file:///x", note: "changed" }) }]);
    await value(callFromHost("code:automation-watch", { watches: [] }));
    await value(invoke("code:mcp-untrust", { project: p.id }));
  });

  it.each([["not a list", {}], ["an unknown event", [{ id: "a", project: "p", server: "s", on: "everything" }]], ["no address", [{ id: "a", project: "p", server: "s", on: "resource" }]], ["too many", Array.from({ length: 51 }, (_, i) => ({ id: `a${i}`, project: "p", server: "s", on: "tools" }))]])("refuses %s", async (_n, watches) => {
    expect((await callFromHost("code:automation-watch", { watches })).ok).toBe(false);
  });
});

describe("skills of MCP servers (code:mcp-skill; docs/product/code.md#skills-from-mcp-servers)", () => {
  const SERVER = path.join(import.meta.dirname, "../test/skills-server.mjs");
  const skill = (body: string) => Object.fromEntries(["release", "notes"].map((name) => [name, { files: { "SKILL.md": `---\nname: ${name}\ndescription: How to ${name}\n---\n${body}` } }]));

  it("are named by their server, asked about by exactly their files, and never by a device or with no one there", async () => {
    const root = repo(path.join(base, "app"));
    const set = (body: string) => writeFileSync(path.join(root, "skills.json"), JSON.stringify(skill(body)));
    set("Tag it.");
    writeFileSync(path.join(root, ".mcp.json"), JSON.stringify({ mcpServers: { team: { command: process.execPath, args: [SERVER] } } }));
    ipc.pick = root;
    const p = await value<{ id: string }>(invoke("code:add-project", {}));
    const at = { project: p.id, name: "team:release", present: true };
    const names = async () => (await value<{ skills: { name: string; source: string }[] }>(callFromHost("code:custom", { project: p.id }))).skills.filter((s) => s.source === "mcp").map((s) => s.name);
    expect(await names()).toEqual([]);
    expect((await callFromHost("code:mcp-skill", at)).ok).toBe(false);

    ipc.answer = 0;
    await value(callFromHost("code:mcp-tools", { project: p.id }));
    expect(await names()).toEqual(["team:release", "team:notes"]);
    const asked = ipc.asked.length;

    expect(await callFromHost("code:mcp-skill", { ...at, present: false })).toMatchObject({ ok: false, error: expect.stringMatching(/isn't approved/) });
    expect(ipc.asked).toHaveLength(asked);
    ipc.answer = 1;
    // A no holds: the model can't ask again and again.
    for (let i = 0; i < 2; i++) expect(await callFromHost("code:mcp-skill", { ...at, name: "team:notes" })).toMatchObject({ ok: false, error: expect.stringMatching(/didn't allow/) });
    expect(ipc.asked).toHaveLength(asked + 1);
    expect(ipc.asked.at(-1)!.message).toContain("team:notes");
    expect(ipc.asked.at(-1)!.detail).toContain("SKILL.md");

    ipc.answer = 0;
    expect((await value<{ output: string }>(callFromHost("code:mcp-skill", at))).output).toContain("Tag it.");
    const after = ipc.asked.length;
    expect((await callFromHost("code:mcp-skill", { ...at, present: false })).ok).toBe(true);
    expect(ipc.asked).toHaveLength(after);

    // Changed on the server: what was approved isn't handed over any more, and the new text is asked about.
    set("Delete it.");
    expect(await callFromHost("code:mcp-skill", at)).toMatchObject({ ok: false, error: expect.stringMatching(/isn't the one its server listed/) });
    ipc.answer = 1;
    expect(await callFromHost("code:mcp-skill", at)).toMatchObject({ ok: false, error: expect.stringMatching(/didn't allow/) });
    expect(ipc.asked).toHaveLength(after + 1);

    expect((await callFromRemote("code:mcp-skill", at)).ok).toBe(false);
    for (const name of ["team:other", "other:release", "release", undefined]) expect((await callFromHost("code:mcp-skill", { ...at, name })).ok).toBe(false);
    await value(invoke("code:mcp-untrust", { project: p.id }));
    expect((await callFromHost("code:mcp-skill", at)).ok).toBe(false);
  });
});

describe("apps of MCP servers (code:mcp-app*; docs/product/code.md#mcp-apps)", () => {
  const SERVER = path.join(import.meta.dirname, "../test/apps-server.mjs");
  const page = { mimeType: "text/html;profile=mcp-app", text: "<p>cart</p>", _meta: { ui: { csp: { connectDomains: ["https://api.example.com", "http://127.0.0.1:9"] } } } };
  const shop = async () => {
    const root = repo(path.join(base, "app"));
    writeFileSync(path.join(root, "app.json"), JSON.stringify(page));
    writeFileSync(path.join(root, ".mcp.json"), JSON.stringify({ mcpServers: { shop: { command: process.execPath, args: [SERVER] }, other: { command: process.execPath, args: [SERVER] } } }));
    ipc.pick = root;
    const p = await value<{ id: string }>(invoke("code:add-project", {}));
    ipc.answer = 0;
    const list = async () => (await value<{ servers: { name: string; tools: { tool: string }[] }[] }>(callFromHost("code:mcp-tools", { project: p.id }))).servers.find((s) => s.name === "shop")!.tools.map((t) => t.tool);
    return { id: p.id, root, list, log: (f: string) => (existsSync(path.join(root, f)) ? readFileSync(path.join(root, f), "utf8") : "") };
  };
  const SHOW = "mcp__shop__show_cart";

  it("stay off until the user turns them on, in the window only", async () => {
    const s = await shop();
    // Off: nothing says apps are supported, and a tool only for apps isn't the model's.
    expect(await s.list()).toEqual(["show_cart", "no_app", "wipe", "list_resources", "read_resource"]);
    expect(s.log("hello.log")).not.toContain("modelcontextprotocol/ui");
    expect((await value<{ app?: unknown }>(callFromHost("code:mcp-call", { project: s.id, name: SHOW, args: {} }))).app).toBeUndefined();
    expect(await invoke("code:mcp-app", { project: s.id, name: SHOW })).toMatchObject({ ok: false, error: expect.stringMatching(/turned off/) });
    expect((await callFromHost("code:mcp-app-call", { project: s.id, name: SHOW, tool: "refresh" })).ok).toBe(false);

    for (const from of [callFromHost, callFromRemote]) expect((await from("code:mcp-apps", { on: true })).ok).toBe(false);
    expect(await value(invoke("code:mcp-apps", { on: "yes" }))).toEqual({ on: false });
    expect(await value(invoke("code:mcp-apps", { on: true }))).toEqual({ on: true });
    await s.list();
    expect(s.log("hello.log")).toContain("modelcontextprotocol/ui");
  });

  it("show the server's own page, with the result the tool gave, and only that", async () => {
    const s = await shop();
    await value(invoke("code:mcp-apps", { on: true }));
    // A conversation opened again: its server isn't started until the user asks.
    expect(await invoke("code:mcp-app", { project: s.id, name: SHOW })).toMatchObject({ ok: false, error: expect.stringMatching(/isn't connected/) });
    expect(await value(invoke("code:mcp-app", { project: s.id, name: SHOW, start: true }))).toMatchObject({ html: "<p>cart</p>", server: "shop", tool: { name: "show_cart" }, domains: { connect: ["https://api.example.com"], resource: [] } });
    expect(await value(callFromHost("code:mcp-call", { project: s.id, name: SHOW, args: {} }))).toMatchObject({ output: "ran show_cart", app: { server: "shop", result: { structuredContent: { items: 2 } } } });
    expect(await invoke("code:mcp-app", { project: s.id, name: "mcp__shop__no_app" })).toMatchObject({ ok: false, error: expect.stringMatching(/no app/) });
    expect((await value<{ contents: unknown[] }>(invoke("code:mcp-app", { project: s.id, name: SHOW, read: "file:///stock.json" }))).contents).toHaveLength(1);
    writeFileSync(path.join(s.root, "app.json"), JSON.stringify({ ...page, mimeType: "text/html" }));
    expect((await invoke("code:mcp-app", { project: s.id, name: SHOW })).ok).toBe(false);
    for (const from of [callFromHost, callFromRemote]) expect((await from("code:mcp-app", { project: s.id, name: SHOW })).ok).toBe(false);
  });

  it("call only their own server's tools for apps, each change asked about by name", async () => {
    const s = await shop();
    await value(invoke("code:mcp-apps", { on: true }));
    await s.list();
    const call = (tool: unknown, args: unknown = {}, more = {}) => callFromHost("code:mcp-app-call", { project: s.id, name: SHOW, tool, args, ...more });
    const asked = ipc.asked.length;
    expect(await value(call("refresh", { page: 2 }))).toMatchObject({ structuredContent: { items: 2 } });
    expect(ipc.asked).toHaveLength(asked);
    expect(await value(call("buy", {}, { find: true }))).toEqual({ name: "mcp__shop__buy", rules: s.id });
    // The model's own tool, a tool that isn't there, and a name that isn't one.
    for (const tool of ["wipe", "read_resource", "mcp__other__buy", "constructor", undefined]) expect((await call(tool)).ok).toBe(false);
    // From a call without an app, or a tool only for apps.
    for (const name of ["mcp__shop__no_app", "mcp__shop__buy", "nothing"]) expect((await call("buy", {}, { name })).ok).toBe(false);
    expect(s.log("calls.log")).toBe('refresh {"page":2}\n');
    // The model can't call what is only for apps.
    expect((await callFromHost("code:mcp-call", { project: s.id, name: "mcp__shop__buy", args: {} })).ok).toBe(false);

    expect((await call("buy", { item: "tea" })).ok).toBe(true);
    expect(ipc.asked.at(-1)!.message).toContain("buy");
    expect(ipc.asked.at(-1)!.message).toContain("shop");
    expect(ipc.asked.at(-1)!.detail).toContain('"item": "tea"');
    expect(s.log("calls.log")).toContain("buy");
    expect((await callFromRemote("code:mcp-app-call", { project: s.id, name: SHOW, tool: "refresh" })).ok).toBe(false);
  });

  it("stop being asked about after a few no's, and at once when many come together", async () => {
    const s = await shop();
    await value(invoke("code:mcp-apps", { on: true }));
    await s.list();
    ipc.answer = 1;
    const before = ipc.asked.length;
    const call = () => callFromHost("code:mcp-app-call", { project: s.id, name: SHOW, tool: "buy", args: {} });
    const all = await Promise.all(Array.from({ length: 12 }, call));
    expect(all.every((r) => !r.ok)).toBe(true);
    expect(ipc.asked).toHaveLength(before + 3);
    ipc.answer = 0;
    expect((await call()).ok).toBe(false);
    expect(ipc.asked).toHaveLength(before + 3);
    // The user opens the app again: it may ask again.
    await value(invoke("code:mcp-app", { project: s.id, name: SHOW }));
    expect((await call()).ok).toBe(true);
    expect(s.log("calls.log").match(/buy/g)).toHaveLength(1);
  });

  it("in a chat are asked about the same way", async () => {
    writeFileSync(path.join(ipc.userData, "x"), "");
    expect((await invoke("chat:mcp-app-call", { name: SHOW, tool: "buy", args: {} })).ok).toBe(false);
    expect((await callFromHost("chat:mcp-app-call", { name: SHOW, tool: "buy", args: {} })).ok).toBe(false);
  });
});

describe("an automation's command (code:automation-*; docs/product/code.md#automations-that-run-a-command)", () => {
  const add = async () => {
    ipc.pick = repo(path.join(base, "app"));
    return value<{ id: string; root: string }>(invoke("code:add-project", {}));
  };

  it("runs only the exact command the user allowed in the native dialog, asked once", async () => {
    const p = await add();
    const at = { project: p.id, automation: "a1", name: "Nightly", command: "echo hello", hooks: false };
    expect((await callFromHost("code:automation-run", at)).ok).toBe(false);
    ipc.answer = 1;
    expect(await callFromHost("code:automation-approve", at)).toEqual({ ok: true, value: false });
    expect((await callFromHost("code:automation-run", at)).ok).toBe(false);
    // Saving again asks again: the user is there, and may have changed their mind.
    ipc.answer = 0;
    expect(await callFromHost("code:automation-approve", at)).toEqual({ ok: true, value: true });
    expect(ipc.asked).toHaveLength(2);
    expect(ipc.asked[1].message).toContain("Nightly");
    expect(ipc.asked[1].detail).toContain("echo hello");
    expect(ipc.asked[1].detail).toContain(p.root);
    expect(await callFromHost("code:automation-run", at)).toMatchObject({ ok: true, value: { exitCode: 0, output: expect.stringContaining("hello") } });
    expect(await callFromHost("code:automation-approve", at)).toEqual({ ok: true, value: true });
    expect(ipc.asked).toHaveLength(2);

    for (const other of [{ ...at, command: "echo hello; echo more" }, { ...at, automation: "a2" }]) expect(await callFromHost("code:automation-run", other)).toMatchObject({ ok: false, error: expect.stringMatching(/isn't the one you approved/) });
    expect((await callFromRemote("code:automation-run", at)).ok).toBe(false);
    await callFromHost("code:automation-forget", { automation: "a1" });
    expect((await callFromHost("code:automation-run", at)).ok).toBe(false);
  });

  it("refuses a command the dialog couldn't show whole", async () => {
    const p = await add();
    ipc.answer = 0;
    for (const command of ["", "echo a\u202eb", "echo \u200bx", "x".repeat(4001)]) expect((await callFromHost("code:automation-approve", { project: p.id, automation: "a1", name: "N", command })).ok, JSON.stringify(command.slice(0, 20))).toBe(false);
    expect(ipc.asked).toEqual([]);
  });
});

describe("plugins from npm (code:plugin-install, -check, -update, -remove, -page)", () => {
  type Info = { id: string; approved: boolean; version?: string; adds: { commands: string[]; panels: string[] }; source?: { version: string }; slots?: unknown[] };
  const publish = (version: string, page = "<p>Notes</p>") => {
    const archive = tgz({
      "package/plugin.json": JSON.stringify({
        name: "Night",
        slots: [
          { slot: "command", name: "standup", description: "Yesterday", prompt: "Summarize $ARGUMENTS." },
          { slot: "panel", id: "notes", title: "Notes", file: "notes.html" },
        ],
      }),
      "package/notes.html": page,
    });
    const tarball = `https://registry.npmjs.org/night/-/night-${version}.tgz`;
    npm.set(tarball, archive);
    const doc = Buffer.from(JSON.stringify({ name: "night", version, dist: { tarball, integrity: `sha512-${createHash("sha512").update(archive).digest("base64")}` } }));
    for (const v of ["latest", version]) npm.set(`https://registry.npmjs.org/night/${v}`, doc);
  };
  const list = async () => (await value<{ plugins: Info[] }>(invoke("code:plugins", {}))).plugins;
  const page = (arg: object = {}) => invoke("code:plugin-page", { id: "user:night", panel: "notes", ...arg });
  beforeEach(() => npm.clear());

  it("asks in the native dialog with what it adds and its exact version, and turns on only what was allowed", async () => {
    publish("1.0.0");
    expect(await value(invoke("code:plugin-install", { source: "night" }))).toEqual({ id: null });
    expect(ipc.asked).toHaveLength(1);
    expect(ipc.asked[0].message).toContain("Night");
    expect(ipc.asked[0].detail).toMatch(/\/night:standup[\s\S]*"Notes"[\s\S]*night@1\.0\.0\nsha512-/);
    expect(await list()).toEqual([]);

    ipc.answer = 0;
    expect(await value(invoke("code:plugin-install", { source: "night" }))).toEqual({ id: "user:night" });
    expect(await list()).toMatchObject([{ id: "user:night", approved: true, source: { version: "1.0.0" }, adds: { commands: ["night:standup"], panels: ["Notes"] } }]);
    expect(await value(page())).toEqual({ html: "<p>Notes</p>" });
  });

  it("offers its command and page only while it is on and unchanged", async () => {
    publish("1.0.0");
    ipc.answer = 0;
    await value(invoke("code:plugin-install", { source: "night@1.0.0" }));
    const p = await addProject("plugins");
    const names = async () => (await value<{ commands: { name: string }[] }>(callFromHost("code:custom", { project: p.id }))).commands.map((c) => c.name);
    const run = () => invoke("code:command-run", { project: p.id, name: "night:standup", args: "Monday" });
    expect(await names()).toEqual(["night:standup"]);
    expect(await value(run())).toEqual({ prompt: "Summarize Monday." });

    const file = path.join(base, "home", ".neuralgtr", "plugins", "night", "notes.html");
    writeFileSync(file, "<p>Changed</p>");
    expect(await names()).toEqual([]);
    expect(await run()).toMatchObject({ ok: false });
    expect(await page()).toMatchObject({ ok: false, error: expect.stringContaining("Review it again") });
    writeFileSync(file, "<p>Notes</p>");
    expect(await page()).toMatchObject({ ok: true });
    expect(await page({ panel: "../plugin.json" })).toMatchObject({ ok: false });
    await value(invoke("code:plugin-forget", { id: "user:night" }));
    expect(await page()).toMatchObject({ ok: false });
  });

  it("updates and removes only after a question each, and forgets the approval with the plugin", async () => {
    publish("1.0.0");
    ipc.answer = 0;
    await value(invoke("code:plugin-install", { source: "night" }));
    expect(await value(invoke("code:plugin-check", { id: "user:night" }))).toEqual({ newest: null });
    publish("1.1.0", "<p>New</p>");
    expect(await value(invoke("code:plugin-check", { id: "user:night" }))).toEqual({ newest: "1.1.0" });
    ipc.answer = 1;
    expect(await value(invoke("code:plugin-update", { id: "user:night" }))).toEqual({ id: null });
    expect(await value(page())).toEqual({ html: "<p>Notes</p>" });
    expect(await value(invoke("code:plugin-remove", { id: "user:night" }))).toEqual({ removed: false });
    ipc.answer = 0;
    await value(invoke("code:plugin-update", { id: "user:night" }));
    expect(ipc.asked.at(-1)!.message).toMatch(/1\.0\.0.*1\.1\.0/);
    expect(await value(page())).toEqual({ html: "<p>New</p>" });

    const dir = path.join(base, "home", ".neuralgtr", "plugins", "night");
    const kept = ["plugin.json", "notes.html"].map((f) => [f, readFileSync(path.join(dir, f))] as const);
    expect(await value(invoke("code:plugin-remove", { id: "user:night" }))).toEqual({ removed: true });
    expect(await list()).toEqual([]);
    // The same files put there again by hand are not on by themselves.
    mkdirSync(dir);
    for (const [f, data] of kept) writeFileSync(path.join(dir, f), data);
    expect(await list()).toMatchObject([{ approved: false }]);
  });

  it.each(["code:plugin-install", "code:plugin-check", "code:plugin-update", "code:plugin-remove", "code:plugin-page"])("keeps %s to the window: not the agent, a paired device or another page", async (channel) => {
    publish("1.0.0");
    ipc.answer = 0;
    const arg = { source: "night", id: "user:night", panel: "notes" };
    expect(await callFromHost(channel, arg)).toMatchObject({ ok: false });
    expect(await callFromRemote(channel, arg)).toMatchObject({ ok: false });
    await expect(invoke(channel, arg, "https://evil.example/")).rejects.toThrow("Not allowed.");
    expect(ipc.asked).toEqual([]);
  });
});
