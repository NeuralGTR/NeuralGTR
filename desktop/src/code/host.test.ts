/**
 * IPC contracts of NeuralGTR Code's main-process side (host.ts), through the raw messages the page and the agent host
 * send: the real handlers, their sender check, real git worktrees in a temporary folder and the real approval code,
 * with only Electron itself stood in for (ipcMain collects the handlers, the native dialogs answer as each test says).
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  handlers: new Map<string, (e: unknown, arg: unknown) => unknown>(),
  userData: "",
  /** The folder the next "Open a project folder" dialog returns. */
  pick: "",
  /** The button the next approval dialog's user presses (0 allows, 1 is "Don't run"). */
  answer: 1,
  asked: [] as { message: string; detail: string }[],
}));

vi.mock("electron", () => {
  const none = () => null;
  const stub = new Proxy({}, { get: () => vi.fn() });
  return {
    ipcMain: { handle: (channel: string, fn: (e: unknown, arg: unknown) => unknown) => ipc.handlers.set(channel, fn), on: vi.fn() },
    app: { getPath: () => ipc.userData, getVersion: () => "0.0.0", on: vi.fn(), isPackaged: false },
    dialog: {
      showOpenDialog: async () => ({ canceled: false, filePaths: [ipc.pick] }),
      showMessageBox: async (opts: { message: string; detail: string }) => {
        ipc.asked.push({ message: opts.message, detail: opts.detail });
        return { response: ipc.answer };
      },
    },
    BrowserWindow: { fromWebContents: none, getFocusedWindow: none, getAllWindows: () => [] },
    shell: stub,
    safeStorage: { isEncryptionAvailable: () => false },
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

const { callFromHost, callFromRemote, installCodeHost } = await import("./host");
const { APP_ORIGIN } = await import("../policy");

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
/** Opens a folder the way the window does: the native folder dialog picks it, the page gets the project's id. */
const openProject = async (root: string) => (await value<{ id: string }>(invoke("code:add-project", {}))) && (await value<{ id: string; root: string }[]>(invoke("code:projects", {}))).find((p) => p.root === root)!.id;
async function addProject(name: string): Promise<{ id: string; root: string }> {
  const root = repo(path.join(base, name));
  ipc.pick = root;
  return { id: await openProject(root), root };
}

beforeAll(() => installCodeHost());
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
  ipc.asked = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("the sender check", () => {
  it.each(["https://evil.example/", "file:///tmp/x.html", ""])("refuses a call from %j", async (url) => {
    await expect(invoke("code:projects", {}, url)).rejects.toThrow("Not allowed.");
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
