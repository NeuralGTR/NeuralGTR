/**
 * The main-process side of NeuralGTR Code (docs/product/desktop.md#the-coding-agent): the project list, the
 * agent's tools, checkpoints and commits, offered to the app window over IPC. The agent loop itself runs
 * in the page (web/src/lib/agent), which already talks to every model; this side does what a web page
 * can't: touch files and run commands, inside the chosen folder and the sandbox only.
 *
 * Every call is checked to come from the app's own page. Projects are named by id: the page never
 * passes a folder path of its own, so a folder becomes reachable only after the user picked it in the
 * native folder dialog.
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { BrowserWindow, app, dialog, ipcMain, shell, type IpcMainInvokeEvent } from "electron";

import { isAppUrl } from "../policy.js";
import { COMPUTER_TOOLS, computerTarget, runComputerTool } from "./computer.js";
import { runExtraTool } from "./extras.js";
import { EXTRA_TOOLS, SCRATCH_DIR, ToolError, approvalText, canPreview, isInside, nextScratchName, projectFolderAllowed, resolveInside } from "./rules.js";
import { commandText, listCustom, nestedInstructions, skillTool } from "./skills.js";
import { Snapshots } from "./snapshots.js";
import {
  deleteFile,
  gitBranch,
  gitCommitTool,
  gitLog,
  moveFile,
  multiEdit,
  readBackground,
  startBackground,
  stopAllBackground,
  stopBackground,
  editFile,
  gitCommit,
  gitDiff,
  gitStatus,
  globTool,
  grepTool,
  listDir,
  projectInstructions,
  readFileTool,
  runCommand,
  sandboxAvailable,
  writeFileTool,
  type Project,
  type ToolResult,
} from "./tools.js";

export interface StoredProject extends Project {
  id: string;
  name: string;
  addedAt: number;
  /** Made by "Start without a folder", in ~/NeuralGTR Code. */
  scratch?: boolean;
}

const file = () => path.join(app.getPath("userData"), "code-projects.json");

function load(): StoredProject[] {
  try {
    const list = JSON.parse(readFileSync(file(), "utf8")) as StoredProject[];
    return Array.isArray(list) ? list.filter((p) => typeof p.id === "string" && typeof p.root === "string") : [];
  } catch {
    return [];
  }
}

function save(list: StoredProject[]): void {
  writeFileSync(file(), JSON.stringify(list, null, 2));
}

function project(id: unknown): StoredProject {
  const p = load().find((x) => x.id === id);
  if (!p) throw new ToolError("This project isn't open any more. Open its folder again.");
  return p;
}

type Args = Record<string, unknown>;
const TOOLS: Record<string, (p: Project, a: Args, signal: AbortSignal) => Promise<ToolResult>> = {
  read_file: (p, a) => readFileTool(p, a as { path: string }),
  skill: (p, a) => skillTool(p, a as { name?: string; file?: string }),
  list_dir: (p, a) => listDir(p, a as { path?: string }),
  glob: (p, a) => globTool(p, a as { pattern: string }),
  grep: (p, a) => grepTool(p, a as { pattern: string }),
  edit_file: (p, a) => editFile(p, a as { path: string; old_string: string; new_string: string }),
  write_file: (p, a) => writeFileTool(p, a as { path: string; content: string }),
  run_command: (p, a, signal) => runCommand(p, a as { command: string }, signal),
  git_status: (p) => gitStatus(p),
  git_diff: (p, a) => gitDiff(p, a as { staged?: boolean }),
  multi_edit: (p, a) => multiEdit(p, a as { path: string; edits: { old_string: string; new_string: string }[] }),
  move_file: (p, a) => moveFile(p, a as { from: string; to: string }),
  delete_file: (p, a) => deleteFile(p, a as { path: string }),
  git_log: (p, a) => gitLog(p, a as { count?: number }),
  git_commit: (p, a) => gitCommitTool(p, a as { message: string }),
  git_branch: (p, a) => gitBranch(p, a as { name?: string; create?: boolean }),
  start_background: (p, a) => startBackground(p, a as { command: string }),
  read_background: (p, a) => readBackground(p, a as { id: string }),
  stop_background: (p, a) => stopBackground(p, a as { id: string }),
};

/** Folders the user let computer access read without asking again, until the app quits. */
const readAllowed = new Set<string>();

/** Running tool calls, so the page's stop button can end a long command. */
const running = new Map<string, AbortController>();

function fromApp(e: IpcMainInvokeEvent): void {
  if (!isAppUrl(e.senderFrame?.url ?? "")) throw new Error("Not allowed.");
}

/** Errors the page should show as text, not as a crash. */
async function guarded<T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function installCodeHost(): void {
  const snaps = new Snapshots(path.join(app.getPath("userData"), "snapshots"));
  const handle = (channel: string, fn: (e: IpcMainInvokeEvent, arg: Args) => Promise<unknown>) =>
    ipcMain.handle(channel, (e, arg: unknown) => {
      fromApp(e);
      return guarded(() => fn(e, (arg && typeof arg === "object" ? arg : {}) as Args));
    });

  handle("code:info", async () => ({ sandbox: sandboxAvailable(), platform: process.platform }));
  handle("code:projects", async () => load());

  handle("code:add-project", async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const opts = { title: "Open a project folder", buttonLabel: "Open", properties: ["openDirectory", "createDirectory"] as ("openDirectory" | "createDirectory")[] };
    const picked = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (picked.canceled || !picked.filePaths[0]) return null;
    const root = path.resolve(picked.filePaths[0]);
    if (!projectFolderAllowed(root, os.homedir())) throw new ToolError("Pick a project folder, not your whole home folder or a system folder.");
    const list = load();
    const existing = list.find((p) => p.root === root);
    if (existing) return existing;
    const p: StoredProject = { id: randomUUID(), root, name: path.basename(root), network: false, addedAt: Date.now() };
    save([p, ...list]);
    return p;
  });

  // Coding without picking a folder: a new empty folder in ~/NeuralGTR Code, made here, never a path from the page.
  handle("code:new-scratch", async () => {
    const base = path.join(os.homedir(), SCRATCH_DIR);
    mkdirSync(base, { recursive: true });
    const list = load();
    let taken: string[] = list.map((p) => path.basename(p.root));
    try {
      taken = [...taken, ...readdirSync(base)];
    } catch {
      // only the list
    }
    const name = nextScratchName(taken);
    const root = path.join(base, name);
    mkdirSync(root);
    const p: StoredProject = { id: randomUUID(), root, name, network: false, addedAt: Date.now(), scratch: true };
    save([p, ...list]);
    return p;
  });

  handle("code:remove-project", async (_e, a) => {
    save(load().filter((p) => p.id !== a.project));
    return true;
  });

  handle("code:set-network", async (_e, a) => {
    const list = load();
    const p = list.find((x) => x.id === a.project);
    if (!p) throw new ToolError("Unknown project.");
    p.network = a.network === true;
    save(list);
    return p;
  });

  // A file inside the project (by relative path, symlinks resolved), or a ToolError.
  const projectFile = (a: Args): string => {
    const root = project(a.project).root;
    const abs = resolveInside(root, String(a.path ?? ""));
    if (!existsSync(abs)) throw new ToolError(`${String(a.path)} doesn't exist.`);
    if (!isInside(realpathSync(root), realpathSync(abs))) throw new ToolError(`${String(a.path)} points outside the project folder.`);
    return abs;
  };

  handle("code:reveal", async (_e, a) => {
    shell.showItemInFolder(a.path ? projectFile(a) : project(a.project).root);
    return true;
  });

  // Opens a page, image, PDF or text file in its default app (a written index.html in the browser). Never anything runnable.
  handle("code:open", async (_e, a) => {
    if (!canPreview(String(a.path ?? ""))) throw new ToolError("Only pages, images, PDFs and text files can be opened from here.");
    const err = await shell.openPath(projectFile(a));
    if (err) throw new ToolError(err);
    return true;
  });

  handle("code:instructions", async (_e, a) => projectInstructions(project(a.project)));
  // Skills and custom slash commands (docs/product/desktop.md#skills-and-slash-commands), read fresh each time.
  handle("code:custom", async (_e, a) => listCustom(project(a.project)));
  handle("code:command", async (_e, a) => commandText(project(a.project), String(a.name ?? "")));
  // AGENTS.md files in the folders between the root and a path the agent touched.
  handle("code:nested-instructions", async (_e, a) => nestedInstructions(project(a.project), String(a.path ?? "")));

  handle("code:tool", async (_e, a) => {
    const p = project(a.project);
    const name = String(a.name);
    const tool = TOOLS[name];
    if (!tool) throw new ToolError(`Unknown tool ${name}.`);
    const callId = typeof a.callId === "string" ? a.callId : randomUUID();
    const ctl = new AbortController();
    running.set(callId, ctl);
    try {
      return await tool(p, (a.args && typeof a.args === "object" ? a.args : {}) as Args, ctl.signal);
    } finally {
      running.delete(callId);
    }
  });

  // Computer access (docs/product/desktop.md#computer-access): the user answers a native dialog for every call,
  // here in the main process, so nothing in the page (a prompt injection, a bad reply) can skip the question.
  // Reading may be allowed for a folder until the app quits; commands and writes are asked every time.
  handle("computer:tool", async (e, a) => {
    const name = String(a.name);
    if (!COMPUTER_TOOLS.has(name)) throw new ToolError(`Unknown tool ${name}.`);
    const args = (a.args && typeof a.args === "object" ? a.args : {}) as Args;
    // The desktop extras act on no path; all but notify are asked about too.
    if (EXTRA_TOOLS.has(name)) {
      if (name !== "notify") {
        const { message, detail } = approvalText(name, args, "");
        const win = BrowserWindow.fromWebContents(e.sender);
        const opts = { type: "warning" as const, message, detail, buttons: ["Allow", "Don't allow"], defaultId: 1, cancelId: 1, noLink: true };
        const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
        if (r.response !== 0) throw new ToolError("The user didn't allow this. Ask them what to do instead.");
      }
      return runExtraTool(name, args);
    }
    const fallback = a.project ? project(a.project).root : os.homedir();
    const target = await computerTarget(name, args, fallback);
    const reading = name === "read_computer_file" || name === "list_computer_dir";
    const folder = name === "read_computer_file" ? path.dirname(target) : target;
    let credentials = false;
    if (!(reading && [...readAllowed].some((d) => isInside(d, target)))) {
      const { message, detail } = approvalText(name, args, target);
      const checkbox = reading
        ? `Don't ask again for files in ${folder} until NeuralGTR quits`
        : name === "run_terminal" && sandboxAvailable()
          ? "Let this command use my keys and credentials (~/.ssh, ~/.aws, ...)"
          : undefined;
      const win = BrowserWindow.fromWebContents(e.sender);
      const opts = {
        type: "warning" as const,
        message,
        detail,
        buttons: [name === "run_terminal" ? "Run" : "Allow", "Don't allow"],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        ...(checkbox ? { checkboxLabel: checkbox, checkboxChecked: false } : {}),
      };
      const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
      if (r.response !== 0) throw new ToolError("The user didn't allow this. Ask them what to do instead.");
      if (reading && r.checkboxChecked) readAllowed.add(folder);
      credentials = name === "run_terminal" && r.checkboxChecked;
    }
    const callId = typeof a.callId === "string" ? a.callId : randomUUID();
    const ctl = new AbortController();
    running.set(callId, ctl);
    try {
      return await runComputerTool(name, args, target, { credentials, signal: ctl.signal });
    } finally {
      running.delete(callId);
    }
  });

  handle("code:abort", async (_e, a) => {
    running.get(String(a.callId))?.abort();
    return true;
  });

  handle("code:checkpoint", async (_e, a) => snaps.take(project(a.project).root, String(a.label ?? "checkpoint")));
  handle("code:restore", async (_e, a) => snaps.restore(project(a.project).root, String(a.id)));
  handle("code:diff-since", async (_e, a) => snaps.diffSince(project(a.project).root, String(a.id)));
  handle("code:commit", async (_e, a) => gitCommit(project(a.project), String(a.message ?? "")));
}

/** Stops every running agent command (the app is quitting). */
export function stopAllCommands(): void {
  for (const c of running.values()) c.abort();
  stopAllBackground();
}
