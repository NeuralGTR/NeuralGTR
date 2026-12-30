/**
 * The main-process side of NeuralGTR Code (docs/product/code.md): the project list, the
 * agent's tools, checkpoints and commits, offered to the app window over IPC. The agent loop itself runs
 * in the page (web/src/lib/agent), which already talks to every model; this side does what a web page
 * can't: touch files and run commands, inside the chosen folder and the sandbox only.
 *
 * Every call is checked to come from the app's own page. Projects are named by id: the page never
 * passes a folder path of its own, so a folder becomes reachable only after the user picked it in the
 * native folder dialog.
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { BrowserWindow, app, dialog, ipcMain, shell, type IpcMainInvokeEvent } from "electron";

import { managedPolicy, policyPath, policyRefusal } from "../managed-policy.js";
import { isAppUrl } from "../policy.js";
import { COMPUTER_TOOLS, computerTarget, runComputerTool } from "./computer.js";
import { installedEditors, openInEditor } from "./editors.js";
import { runExtraTool } from "./extras.js";
import { SCREEN_TOOLS } from "./screen-rules.js";
import { refresh } from "../app-host/screen-system.js";
import { cloudSource, cloudStart, cloudStatus, cloudStop, cloudTool } from "./cloud.js";
import { SCREEN_ACCESS, openScreenSettings, restartForScreenControl, screenPermissions, screenSettings, screenStatus, screenTool, screenTurnEnded, setScreenSettings, stopAppControl, showLiveApp, stopScreenControl } from "./screen.js";
import { CODE_PROJECTS_FILE, EXTRA_TOOLS, SCRATCH_DIR, ToolError, addFolders, approvalText, computerPolicy, canPreview, isInside, nextScratchName, projectFolderAllowed, remoteCallAllowed } from "./rules.js";
import {
  commandBlock,
  commandText,
  deleteSkill,
  exportSkill,
  folderFiles,
  getSkill,
  installSkill,
  listAgents,
  listCustom,
  nestedInstructions,
  runCommandFile,
  saveSkill,
  skillTool,
  type Scope,
} from "./skills.js";
import { addCatalog, readCatalogs, refreshCatalog, refreshDue, removeCatalog } from "./skill-catalogs.js";
import { readZip } from "./zip.js";
import { projectFiles } from "./project-files.js";
import { projectMap } from "./project-map.js";
import { approvalDetail, listReferences, referencesForPrompt, setReferenceApproval } from "./references.js";
import { approveFile, forget, forgetProject, isChanged, isTrusted, trust } from "./trust.js";
import { blocks, hookNote, hooksHash, hooksJson, loadHooks, parseHooks, userHooksPath, type Hook } from "./hooks.js";
import { browserSettings, browserTool, browserView, closeBrowser, scriptPage, setBrowserEmitter } from "./browser.js";
import { parseViewOp } from "./browser-rules.js";
import { appCall, callChatTool, callTool as callMcpTool, chatProject, chatToolReadOnly, chatTools, closeConnections, connectedSkills, listServers, mcpSkill, openApp, projectTools, readForApp, saveUserServers, setFormAsker, setServerPlace, signInServer, unapprovedServers, untrustProject, watchServer, watchServersInAccount } from "./mcp-host.js";
import { keepFramesInPlace, mcpAppsOn, setMcpApps } from "./mcp-apps.js";
import { appCallQuestion, chatCallQuestion, checkFormAnswer, type FormAnswer, type FormRequest } from "./mcp.js";
import { isTool, runHooks, runTool, turnEndHooks } from "./run-tool.js";
import { stopLanguageServers } from "./lsp.js";
import { installPlugin, newestPlugin, removePlugin, updatePlugin, type Ask as AskInstall } from "./plugin-install.js";
import { loadPlugins, pluginAdds, pluginCommand, pluginCommands, pluginSummary, type Plugin } from "./plugins.js";
import { loadRemembered, REMEMBERABLE_EXTRAS, rememberedCommand, saveRemembered, type Remembered } from "./remembered.js";
import { Snapshots } from "./snapshots.js";
import { scriptLine } from "@/lib/agent/automations";
import { approvalHash, commandProblem, enoughFor, fitsDialog, readScript, scriptRun, type AutomationCommand } from "./automation-command.js";
import { automationWatcher } from "./automation-watch.js";
import { Secrets } from "./secrets.js";
import { computerId, computerName } from "./this-computer.js";
import { closeTerminal, detachAllTerminals, openTerminal, setTerminalEmitter, terminalClear, terminalInput, terminalInterrupt, terminalKeys, terminalResize, terminalState, type TerminalState } from "./terminal.js";
import { backgroundEnded, backgroundRunning, gitCommit, locate, networkOffReady, projectChecks, projectInstructions, projectRoots, sandboxAvailable, sandboxCovers, sandboxKnown, sandboxed, setUpNetworkOff, stopAllBackground, type Project } from "./tools.js";
import { createWorktree, finishTaskWorktree, mergeHelper, mergeWorktree, removeWorktree, worktreeStatus } from "./worktrees.js";
import { appLocale } from "../app-locale.js";
import { translator } from "../i18n.js";

const say = translator("desktop.dialogs", appLocale);

export interface StoredProject extends Project {
  id: string;
  name: string;
  addedAt: number;
  /** Made by "Start without a folder", in ~/NeuralGTR Code. */
  scratch?: boolean;
  /** A session's own git worktree of this project id (docs/product/code.md#worktrees); hidden from the project list. */
  worktreeOf?: string;
  branch?: string;
  baseBranch?: string;
  /** Made for an editing subagent (code:task-worktree), not a session; removed when it ends. */
  task?: boolean;
  /** Made for a helper session a lead started (code:helper-worktree, docs/product/code.md#helper-sessions). */
  helper?: boolean;
}

const file = () => path.join(app.getPath("userData"), CODE_PROJECTS_FILE);

function load(): StoredProject[] {
  try {
    const list = JSON.parse(readFileSync(file(), "utf8")) as StoredProject[];
    if (!Array.isArray(list)) return [];
    // A managed policy that requires the sandbox shows (and runs) every project with it on; nothing saved changes.
    const required = managedPolicy()?.sandbox === "required";
    return list
      .filter((p) => typeof p.id === "string" && typeof p.root === "string")
      .map((p) => (p.folders === undefined || (Array.isArray(p.folders) && p.folders.every((f) => typeof f === "string" && path.isAbsolute(f))) ? p : { ...p, folders: undefined }))
      .map((p) => (required ? { ...p, sandbox: true } : p));
  } catch {
    return [];
  }
}

function save(list: StoredProject[]): void {
  writeFileSync(file(), JSON.stringify(list, null, 2));
}

export function project(id: unknown): StoredProject {
  const p = load().find((x) => x.id === id);
  if (!p) throw new ToolError("This project isn't open any more. Open its folder again.");
  return p;
}

type Args = Record<string, unknown>;

/** What the user asked not to be asked about again (docs/product/code.md#remembered-approvals), read on first use. */
let rememberedList: Remembered | null = null;
const remembered = () => (rememberedList ??= loadRemembered());
const setRemembered = (r: Remembered) => {
  rememberedList = r;
  saveRemembered(r);
  return r;
};
const remember = (kind: "folders" | "tools" | "files", value: string) => {
  const r = remembered();
  if (!r[kind].includes(value)) setRemembered({ ...r, [kind]: [...r[kind], value] });
};

/** The secrets the user gave sessions' commands, in memory only (secrets.ts, docs/product/code.md#secrets). */
const secrets = new Secrets();

/** The longest an automation's command runs. */
const AUTOMATION_COMMAND_MS = 590_000;

/** Running tool calls, so the page's stop button can end a long command. */
const running = new Map<string, AbortController>();

const isDirectory = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** A project as the page sees it, with its folders that aren't there any more (moved, renamed or deleted) in `missing`. */
const withMissing = (p: StoredProject): StoredProject & { missing?: string[] } => {
  const missing = [p.root, ...(p.folders ?? [])].filter((f) => !isDirectory(f));
  return missing.length ? { ...p, missing } : p;
};

/** The closest folder above `p` that is still there, where the dialog that finds a moved folder starts. */
const nearestFolder = (p: string) => {
  let d = path.dirname(p);
  while (!isDirectory(d) && path.dirname(d) !== d) d = path.dirname(d);
  return d;
};

export function fromApp(e: IpcMainInvokeEvent): void {
  if (!isAppUrl(e.senderFrame?.url ?? "")) throw new Error("Not allowed.");
}

/**
 * The window a dialog belongs to: the one that made the call, or for a call from the agent host (no window of its
 * own) the focused app window, else none (the dialog then stands alone).
 */
const windowOf = (e: IpcMainInvokeEvent | null) => (e ? BrowserWindow.fromWebContents(e.sender) : (BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null));

/**
 * The calls the agent host (docs/product/agent-host.md) may make: the ones a turn needs, nothing that picks folders,
 * opens dialogs of its own or changes settings. Each runs the same handler, with the same checks, as the window's.
 */
const HOST_CHANNELS = new Set([
  "code:tool",
  // A cloud session's tool calls, to its own cloud computer (cloud.ts); never starting, stopping or paying for one.
  "code:cloud-tool",
  // The managed policy, read each turn for the modes and rules it fixes (docs/product/code.md#managed-policy).
  "code:managed-policy",
  // Approved plugins' hooks for each turn (docs/product/code.md#plugins); unapproved ones are asked about here.
  "code:plugins",
  "code:mcp-tools",
  "code:mcp-call",
  "code:mcp-skill",
  // An MCP app's call, checked against the session's rules there and asked about here (docs/product/code.md#mcp-apps).
  "code:mcp-app-call",
  "code:browser",
  "computer:tool",
  // Whether screen control is on (docs/product/code.md#screen-control): the host offers the screen tools only then.
  "screen:status",
  // A turn that used the screen ended: screen control ends with it and the window comes back.
  "screen:done",
  // A secret the user typed in the window for this call becomes the session's (secrets.ts), by name only: the value never
  // goes to the agent host, which has no way to offer one or read one back.
  // An automation's fixed command or script (automation-command.ts): approved by the user in a native dialog when it is
  // saved, and run only while it is exactly what they approved.
  "code:automation-approve",
  "code:automation-run",
  "code:automation-forget",
  // What the MCP servers an automation listens to say (automation-watch.ts).
  "code:automation-watch",
  "code:automation-events",
  "code:secret-take",
  "code:secret-forget",
  "code:abort",
  "code:background-ended",
  "code:checkpoint",
  "code:restore",
  "code:custom",
  "code:agents",
  "code:command-run",
  "code:instructions",
  // The project map in the prompt (docs/product/code.md#project-map): declaration lines of the project's own files.
  "code:project-map",
  // The project's own test, lint and build commands in the prompt (docs/product/code.md#project-checks).
  "code:project-checks",
  // The references the prompt lists (docs/product/code.md#references); a project's file is asked about first.
  "code:references",
  // What an automation went without, for its result: names only, asks nothing.
  "code:unapproved",
  "code:nested-instructions",
  "code:hooks-turn-end",
  // An editing subagent's own worktree (docs/product/code.md#subagents-that-edit): the user approves each `task`
  // call that asks for one, in the page, before the host makes it. Only worktrees made this way can be ended here.
  "code:task-worktree",
  "code:task-worktree-done",
  // A helper session's worktree, and merging it into the lead's folder (docs/product/code.md#helper-sessions): the
  // host asks the user about each start_helper call (unless the session is in full auto) and each merge_helper call.
  // Only worktrees made this way can be merged here; a worktree session's merge stays a click in the window.
  "code:helper-worktree",
  "code:helper-merge",
  // The agent's own session worktrees (docs/product/code.md#session-and-worktree-tools): made, moved into and removed
  // only after the user's OK in the page, like an edit; removing never forces and keeps an unmerged branch.
  "code:agent-worktree-create",
  "code:agent-worktree-list",
  "code:agent-worktree-remove",
]);
type Handler = (e: IpcMainInvokeEvent | null, arg: Args) => Promise<unknown>;
const handlers = new Map<string, Handler>();

/** A call from the agent host, answered like a window's: { ok, value } or { ok: false, error }. */
export function callFromHost(channel: string, arg: unknown): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> {
  const fn = HOST_CHANNELS.has(channel) ? handlers.get(channel) : undefined;
  if (!fn) return Promise.resolve({ ok: false, error: "Not allowed." });
  return guarded(() => fn(null, (arg && typeof arg === "object" ? arg : {}) as Args)).then((r) => secrets.clean(r));
}

/** A paired device's call (docs/product/remote.md), through the agent host: only the remote allowlist (rules.ts). */
export function callFromRemote(channel: string, arg: unknown): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> {
  const fn = remoteCallAllowed(channel, arg) ? handlers.get(channel) : undefined;
  if (!fn) return Promise.resolve({ ok: false, error: "This device can't do that." });
  return guarded(() => fn(null, (arg && typeof arg === "object" ? arg : {}) as Args)).then((r) => secrets.clean(r));
}

/** Throws when the managed policy refuses this call (docs/product/code.md#managed-policy). */
function checkPolicy(name: string, args: Args): void {
  const refused = policyRefusal(managedPolicy(), name, args);
  if (refused) throw new ToolError(refused);
}

/** Errors the page should show as text, not as a crash. */
async function guarded<T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    // What runs below asks whether there is a sandbox, and must not stand still for the answer.
    await sandboxKnown();
    return { ok: true, value: await fn() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** A project and every worktree of it, also those made from another worktree (a subagent's or helper's). */
const withWorktrees = (list: StoredProject[], id: string): StoredProject[] => list.flatMap((x) => (x.id === id ? [x] : x.worktreeOf === id ? withWorktrees(list, x.id) : []));

/** Whose approvals count for a project: a worktree's are those of the project it was made from, however deep. */
function approver(p: StoredProject): StoredProject {
  const list = load();
  let at = p;
  for (let up; at.worktreeOf && (up = list.find((x) => x.id === at.worktreeOf)); ) at = up;
  return at;
}
const approvedAs = (p: StoredProject): string => {
  const at = approver(p);
  return at.worktreeOf ?? at.id;
};
const forMcp = (p: StoredProject, unattended = false) => ({ ...p, approvedAs: approvedAs(p), unattended });

/** For what an automation starts that no hook watches: also not while the approved hooks are changed or gone. */
async function sameHooks(a: Record<string, unknown>): Promise<void> {
  if (a.unattended === true && a.hooks !== false) await activeHooks(null, { ...project(a.project), unattended: true });
}

/**
 * The hooks that apply to a project now: yours, plus the project's when the user approved that exact file (trust.ts). An
 * automation asks nothing: it goes without hooks that were never approved, and nothing runs in it while the approved ones
 * are changed or gone, as they may be what watches it.
 */
async function activeHooks(e: IpcMainInvokeEvent | null, p: StoredProject & { unattended?: boolean }): Promise<Hook[]> {
  const files = await loadHooks(p.root);
  const proj = files.project;
  if (p.unattended && isChanged("hooks", approvedAs(p), proj?.hash ?? null))
    throw new ToolError("The project's hooks aren't the ones the user approved: .neuralgtr/hooks.json was changed or removed. Nothing more runs in this automation, as no one is at the computer to approve them. End here, and say so in your final answer.");
  if (!proj || proj.error || !proj.hooks.length) return files.user;
  if (p.unattended) return isTrusted("hooks", approvedAs(p), proj.hash) ? [...files.user, ...proj.hooks] : files.user;
  const list = proj.hooks.map((h) => `• ${h.event}${h.tools ? ` (${h.tools.join(", ")})` : ""}: ${h.command}`).join("\n");
  // A worktree session shares its project's approval: the same file asks once.
  const ok = await approveFile(e, "hooks", approvedAs(p), proj.hash, {
    message: say("hooksMessage", { project: p.name }),
    detail: say("hooksDetail", { list: list.slice(0, 3000), sandbox: sandboxed(p) ? "on" : "off" }),
    allow: say("hooksAllow"),
  });
  return ok ? [...files.user, ...proj.hooks] : files.user;
}


/**
 * The question before an MCP call that may change something, in a native dialog. No question for a tool its server marks
 * as only reading, or one the user ticked "Don't ask again" for.
 */
async function mcpAllowed(e: IpcMainInvokeEvent | null, name: string, readOnly: boolean, question: () => { message: string; detail: string }): Promise<boolean> {
  if (readOnly || remembered().tools.includes(`mcp:${name}`)) return true;
  const win = windowOf(e);
  const opts = { type: "warning" as const, ...question(), buttons: [say("allow"), say("dontAllow")], defaultId: 1, cancelId: 1, noLink: true, checkboxLabel: say("dontAskTool"), checkboxChecked: false };
  const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  if (r.response !== 0) return false;
  if (r.checkboxChecked) remember("tools", `mcp:${name}`);
  return true;
}

/** How often an app may be told no before its calls are refused without asking, until the user opens it again. */
const APP_DECLINES = 3;
const declinedApps = new Map<string, number>();
/** Apps' questions come one at a time, and only a few may wait: a page can't bury the user in dialogs. */
const MAX_APP_QUESTIONS = 5;
let appQuestions = 0;
let lastAppQuestion: Promise<unknown> = Promise.resolve();
async function inTurn<T>(ask: () => Promise<T>): Promise<T> {
  if (appQuestions >= MAX_APP_QUESTIONS) throw new ToolError("Too many calls are waiting for the user.");
  appQuestions++;
  const mine = lastAppQuestion.then(ask);
  lastAppQuestion = mine.catch(() => undefined);
  try {
    return await mine;
  } finally {
    appQuestions--;
  }
}

/** Where a plugin's approval is kept: yours once for every project, a project's per project (a worktree shares it). */
const pluginKey = (pl: Plugin, p: StoredProject | null) => `${pl.scope === "user" ? "user" : approvedAs(p!)}/${pl.id}`;

/**
 * Plugins for the page and the agent host (docs/product/code.md#plugins). Only approved ones carry their hooks,
 * themes and slots; with `ask`, each one not approved yet is asked about in a native dialog (once per change of its
 * files; "Don't run" holds until the app quits).
 */
async function pluginList(e: IpcMainInvokeEvent | null, p: StoredProject | null, ask: boolean) {
  const out = [];
  for (const pl of await loadPlugins(p?.root ?? null)) {
    const key = pluginKey(pl, p);
    let approved = !pl.error && isTrusted("plugin", key, pl.hash);
    if (!approved && ask && !pl.error && pl.manifest) {
      approved = await approveFile(e, "plugin", key, pl.hash, {
        message: say("pluginMessage", { name: pl.manifest.name, project: pl.scope === "project" ? p!.name : "none" }),
        detail: say("pluginDetail", { summary: pluginSummary(pl), dir: pl.dir }),
        allow: say("pluginAllow"),
      });
    }
    const m = pl.manifest;
    out.push({
      id: pl.id,
      scope: pl.scope,
      name: m?.name ?? path.basename(pl.dir),
      version: m?.version,
      description: m?.description,
      dir: pl.dir,
      approved,
      error: pl.error,
      adds: pluginAdds(pl),
      source: pl.source,
      ...(approved && m ? { hooks: pl.hooks, themes: m.themes, slots: m.slots } : {}),
    });
  }
  return { plugins: out };
}

/** The plugins turned on for a project (null: only yours): their commands and panels count, nobody else's. */
const pluginsOn = async (p: StoredProject | null): Promise<Plugin[]> => (await loadPlugins(p?.root ?? null)).filter((pl) => pl.manifest && !pl.error && isTrusted("plugin", pluginKey(pl, p), pl.hash));

export function installCodeHost(): void {
  const snaps = new Snapshots(path.join(app.getPath("userData"), "snapshots"));
  const handle = (channel: string, fn: Handler) => {
    handlers.set(channel, fn);
    ipcMain.handle(channel, (e, arg: unknown) => {
      fromApp(e);
      return guarded(() => fn(e, (arg && typeof arg === "object" ? arg : {}) as Args));
    });
  };

  // `computer`: what this computer's synced Code sessions carry (docs/product/sync.md#code-sessions).
  handle("code:info", async () => ({ sandbox: sandboxAvailable(), platform: process.platform, computer: { id: computerId(), name: computerName(), platform: process.platform } }));
  // The managed policy in force (docs/product/code.md#managed-policy), so the page can show what is locked. Enforced
  // here in the main process either way.
  handle("code:managed-policy", async () => ({ policy: managedPolicy(), path: policyPath() }));
  handle("code:projects", async () => load().map(withMissing));
  handle("code:plugins", async (e, a) => pluginList(e, a.project ? project(a.project) : null, a.ask === true));
  // Settings → Code → Plugins: forget an approval, so the plugin is off until it is approved again.
  handle("code:plugin-forget", async (_e, a) => {
    const p = a.project ? project(a.project) : null;
    const pl = (await loadPlugins(p?.root ?? null)).find((x) => x.id === a.id);
    if (!pl) throw new ToolError("No such plugin.");
    forget("plugin", pluginKey(pl, p));
    return { ok: true };
  });
  // Installing, updating and removing (docs/product/code.md#installing-plugins): only the window's, never the agent
  // host's or a paired device's. The question is asked here, over what was fetched and checked; a yes turns on exactly that.
  const askPlugin =
    (e: IpcMainInvokeEvent | null): AskInstall =>
    async (q) => {
      const win = windowOf(e);
      const detail = say("pluginInstallDetail", { summary: q.summary, source: q.source });
      const opts = {
        type: "warning" as const,
        message: say("pluginInstallMessage", { action: q.action, name: q.name, version: q.version, before: q.before }),
        detail: detail.slice(0, 6000),
        buttons: [say("pluginInstallAllow", { action: q.action }), say("cancel")],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      };
      return (win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)).response === 0;
    };
  const put = (r: { id: string; hash: string } | null) => {
    if (r) trust("plugin", `user/${r.id}`, r.hash);
    return { id: r?.id ?? null };
  };
  handle("code:plugin-install", async (e, a) => put(await installPlugin(String(a.source ?? "").slice(0, 1000), askPlugin(e))));
  handle("code:plugin-check", async (_e, a) => ({ newest: await newestPlugin(String(a.id ?? "")) }));
  handle("code:plugin-update", async (e, a) => put(await updatePlugin(String(a.id ?? ""), askPlugin(e))));
  handle("code:plugin-remove", async (e, a) => {
    const id = String(a.id ?? "");
    const removed = await removePlugin(id, async (pl) => {
      const win = windowOf(e);
      const opts = {
        type: "warning" as const,
        message: say("pluginRemoveMessage", { name: pl.manifest?.name ?? path.basename(pl.dir) }),
        detail: say("pluginRemoveDetail", { dir: pl.dir }),
        buttons: [say("pluginRemoveAllow"), say("cancel")],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      };
      return (win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)).response === 0;
    });
    if (removed) forget("plugin", `user/${id}`);
    return { removed };
  });
  // A panel's page, for the sandboxed frame it runs in: read again each time, so only text that is approved now.
  handle("code:plugin-page", async (_e, a) => {
    const pl = (await pluginsOn(a.project ? project(a.project) : null)).find((x) => x.id === a.id);
    const slot = pl?.manifest?.slots.find((s) => s.slot === "panel" && s.id === a.panel);
    const html = slot?.slot === "panel" ? pl?.pages.get(slot.file) : undefined;
    if (html === undefined) throw new ToolError("This plugin isn't on, or it changed. Review it again.");
    return { html };
  });

  // Folders picked in a native dialog, never paths from the page. Several may be picked at once.
  const pickFolders = async (e: IpcMainInvokeEvent | null, title: string, buttonLabel: string): Promise<string[]> => {
    const win = windowOf(e);
    const opts = { title, buttonLabel, properties: ["openDirectory", "createDirectory", "multiSelections"] as ("openDirectory" | "createDirectory" | "multiSelections")[] };
    const picked = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return picked.canceled ? [] : picked.filePaths.map((f) => path.resolve(f));
  };

  // The folders dialog (docs/product/code.md#projects-with-several-folders) gathers folders one pick or drop at a
  // time before the project opens. The main process keeps each under a random id for the window that picked it, and
  // the page sends back only those ids, never a path: a folder still comes only from the native dialog or a real drop.
  const staged = new Map<number | undefined, Map<string, string>>();
  const stage = (e: IpcMainInvokeEvent | null, dirs: string[]) => {
    const mine = staged.get(e?.sender?.id) ?? new Map<string, string>();
    staged.set(e?.sender?.id, mine);
    return dirs.map((dir) => {
      if (!isDirectory(dir)) throw new ToolError(`${path.basename(dir)} isn't a folder.`);
      if (!projectFolderAllowed(dir, os.homedir())) throw new ToolError(`${dir} can't be part of a project: pick a project folder, not your whole home folder or a system folder.`);
      if (mine.size >= 64) mine.delete(mine.keys().next().value as string);
      const id = randomUUID();
      mine.set(id, dir);
      return { id, name: path.basename(dir), path: dir };
    });
  };
  // Folders the page sent back by id: undefined when it sent none (the old one-dialog way), else every one must be known.
  const stagedFolders = (e: IpcMainInvokeEvent | null, ids: unknown): string[] | undefined => {
    if (ids === undefined) return undefined;
    const mine = staged.get(e?.sender?.id);
    if (!Array.isArray(ids) || !ids.length || ids.length > 64) throw new ToolError("Add a folder first.");
    return ids.map((id) => {
      const dir = typeof id === "string" ? mine?.get(id) : undefined;
      if (!dir) throw new ToolError("That folder isn't picked any more. Add it again.");
      return dir;
    });
  };
  handle("code:pick-folder", async (e) => stage(e, await pickFolders(e, "Add folders", "Add")));
  // Not in the preload's CALLS: only its drop handler sends this, with the paths Electron gives for files the user
  // dropped (webUtils.getPathForFile), so a page can't name a path of its own.
  handle("code:stage-dropped", async (e, a) => {
    const paths = Array.isArray(a.paths) ? a.paths.filter((x): x is string => typeof x === "string" && path.isAbsolute(x)).slice(0, 64) : [];
    return stage(e, paths.map((x) => path.resolve(x)));
  });

  // A project with one folder, or several (docs/product/code.md#projects-with-several-folders): the first is the
  // main folder, the rest are kept with the project, so every later session in it has them all. `folders` are ids
  // from the folders dialog; without them the native dialog asks.
  handle("code:add-project", async (e, a) => {
    const [root, ...more] = stagedFolders(e, a.folders) ?? (await pickFolders(e, "Open project folders", "Open"));
    if (!root) return null;
    if (!projectFolderAllowed(root, os.homedir())) throw new ToolError("Pick a project folder, not your whole home folder or a system folder.");
    const list = load();
    const existing = list.find((p) => p.root === root && !p.worktreeOf);
    if (existing) {
      if (!more.length) return existing;
      const folders = addFolders(existing.root, existing.folders ?? [], more, os.homedir());
      for (const x of list) if (x.id === existing.id || x.worktreeOf === existing.id) x.folders = folders;
      save(list);
      return { ...existing, folders };
    }
    const folders = addFolders(root, [], more, os.homedir());
    const p: StoredProject = { id: randomUUID(), root, name: path.basename(root), network: true, addedAt: Date.now(), ...(folders.length ? { folders } : {}) };
    save([p, ...list]);
    return p;
  });

  // More folders for a project, or one taken out of it (docs/product/code.md#projects-with-several-folders). Window
  // only (not HOST_CHANNELS): only the user changes which folders the agent may work in. A worktree session of the
  // project gets the same folders.
  const setFolders = (id: unknown, change: (p: StoredProject) => string[]): StoredProject => {
    const list = load();
    const p = list.find((x) => x.id === id && !x.worktreeOf && !x.task);
    if (!p) throw new ToolError("This project isn't open any more. Open its folder again.");
    const folders = change(p);
    for (const x of list) {
      if (x.id !== p.id && x.worktreeOf !== p.id) continue;
      if (x.task || x.helper) continue; // an editing subagent or helper works only in its own copy
      if (folders.length) x.folders = folders;
      else delete x.folders;
      void closeTerminal(x.id); // its sandbox changed
    }
    save(list);
    return { ...p, ...(folders.length ? { folders } : {}) };
  };
  handle("code:add-folder", async (e, a) => {
    const p = project(a.project);
    const picked = stagedFolders(e, a.folders) ?? (await pickFolders(e, `Add folders to ${p.name}`, "Add"));
    if (!picked.length) return p;
    return setFolders(a.project, (x) => addFolders(x.root, x.folders ?? [], picked, os.homedir()));
  });
  handle("code:remove-folder", async (_e, a) => setFolders(a.project, (x) => (x.folders ?? []).filter((f) => f !== a.folder)));

  // A folder that was moved, renamed or deleted (docs/product/code.md#when-a-folder-moves): the user finds it again in a
  // native dialog, never a path from the page. Without `folder` it is the project's main folder, else that one of its
  // other folders. Window only (not HOST_CHANNELS): only the user changes which folders the agent may work in. The
  // project keeps its id, so its sessions, settings and approvals stay with it; a hooks or MCP file the new folder
  // holds is asked about again unless its content is the one approved (trust.ts).
  handle("code:relocate-folder", async (e, a) => {
    const p = project(a.project);
    if (p.worktreeOf || p.task || p.helper) throw new ToolError("Find the project's own folder, not a session's worktree.");
    const old = a.folder === undefined ? p.root : (p.folders ?? []).find((f) => f === a.folder);
    if (!old) throw new ToolError("That folder isn't part of this project any more.");
    const win = windowOf(e);
    const opts = {
      title: say("relocateTitle", { name: path.basename(old) }),
      message: say("relocateMessage", { path: old }),
      buttonLabel: say("relocateButton"),
      defaultPath: nearestFolder(old),
      properties: ["openDirectory"] as "openDirectory"[],
    };
    const picked = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (picked.canceled || !picked.filePaths[0]) return withMissing(p);
    const dir = path.resolve(picked.filePaths[0]);
    if (!isDirectory(dir)) throw new ToolError(`${path.basename(dir)} isn't a folder.`);
    if (!projectFolderAllowed(dir, os.homedir())) throw new ToolError(`${dir} can't be part of a project: pick a project folder, not your whole home folder or a system folder.`);
    if (old !== p.root) return withMissing(setFolders(p.id, (x) => addFolders(x.root, (x.folders ?? []).filter((f) => f !== old), [dir], os.homedir())));
    const list = load();
    if (list.some((x) => x.id !== p.id && !x.worktreeOf && x.root === dir)) throw new ToolError(`${dir} is already open as another project.`);
    // The other folders are checked against the new main folder, as when they were added.
    const folders = addFolders(dir, [], p.folders ?? [], os.homedir());
    const name = p.name === path.basename(old) ? path.basename(dir) : p.name;
    for (const x of list) {
      if (x.id !== p.id) continue;
      x.root = dir;
      x.name = name;
      if (folders.length) x.folders = folders;
      else delete x.folders;
    }
    save(list);
    void closeTerminal(p.id); // its shell and sandbox were for the old folder
    return withMissing({ ...p, root: dir, name, ...(folders.length ? { folders } : {}) });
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
    const p: StoredProject = { id: randomUUID(), root, name, network: true, addedAt: Date.now(), scratch: true };
    save([p, ...list]);
    return p;
  });

  handle("code:remove-project", async (_e, a) => {
    closeBrowser(String(a.project));
    // Its worktree sessions' entries go too (their folders stay until git's `worktree prune` or you remove them).
    save(load().filter((p) => p.id !== a.project && p.worktreeOf !== a.project));
    forgetProject(String(a.project));
    void closeTerminal(String(a.project));
    return true;
  });

  // Per-session worktrees (docs/product/code.md#worktrees). Window only (not HOST_CHANNELS): the user asks for
  // each in the app. The page names the project by id; the folder is chosen here, under ~/NeuralGTR Code/.worktrees.
  const worktreeOf = (id: unknown) => {
    const wt = project(id);
    if (!wt.worktreeOf || !wt.branch || !wt.baseBranch) throw new ToolError("This session doesn't have its own worktree.");
    // The project's own git calls may write its git folder too (it lies outside the folder when the project is itself a linked worktree).
    return { wt: { ...wt, branch: wt.branch, baseBranch: wt.baseBranch }, main: { ...project(wt.worktreeOf), gitCommonDir: wt.gitCommonDir } };
  };
  const sessionWorktree = async (main: StoredProject) => {
    if (main.worktreeOf) throw new ToolError("This session is already in a worktree.");
    const name = `session-${randomUUID().slice(0, 6)}`;
    const dir = path.join(os.homedir(), SCRATCH_DIR, ".worktrees", `${main.name.replace(/[^\w.-]+/g, "-").slice(0, 40)}-${main.id.slice(0, 8)}`, name);
    const w = await createWorktree(main, dir, name);
    const p: StoredProject = {
      id: randomUUID(),
      root: w.root,
      name: main.name,
      network: main.network,
      ...(main.sandbox === true ? { sandbox: true } : {}),
      // The project's other folders stay shared: only the main folder gets its own checkout.
      ...(main.folders?.length ? { folders: main.folders } : {}),
      addedAt: Date.now(),
      worktreeOf: main.id,
      branch: w.branch,
      baseBranch: w.baseBranch,
      gitCommonDir: w.gitCommonDir,
    };
    save([...load(), p]);
    return p;
  };
  handle("code:worktree-create", async (_e, a) => sessionWorktree(project(a.project)));
  // The agent's worktree tools (docs/product/code.md#session-and-worktree-tools); the host asks the user about making,
  // moving into and removing one like an edit. Only session worktrees (ngtr/session-…) of the session's project are
  // removed here, never one a session works in, never with uncommitted changes, and the branch only when it is merged.
  const SESSION_BRANCH = /^ngtr\/session-[a-z0-9-]{1,40}$/;
  handle("code:agent-worktree-create", async (_e, a) => {
    const from = project(a.project);
    return sessionWorktree(from.worktreeOf ? project(from.worktreeOf) : from);
  });
  handle("code:agent-worktree-list", async (_e, a) => {
    const from = project(a.project);
    const mainId = from.worktreeOf ?? from.id;
    return load()
      .filter((p) => p.worktreeOf === mainId)
      .map((p) => ({ id: p.id, root: p.root, branch: p.branch, baseBranch: p.baseBranch }));
  });
  handle("code:agent-worktree-remove", async (_e, a) => {
    const from = project(a.project);
    const mainId = from.worktreeOf ?? from.id;
    const wt = load().find((p) => p.id === a.worktree && p.worktreeOf === mainId);
    if (!wt?.branch) throw new ToolError("That isn't one of this project's worktrees.");
    if (!SESSION_BRANCH.test(wt.branch)) throw new ToolError(`${wt.branch} isn't a session's worktree; a subagent's or helper's ends with its work, and others are removed in the window.`);
    if (wt.id === from.id || (Array.isArray(a.inUse) && a.inUse.includes(wt.id))) throw new ToolError("A session works in that worktree; it can't be removed while it does.");
    void closeTerminal(wt.id);
    closeConnections(wt.id);
    const r = await removeWorktree({ ...project(mainId), gitCommonDir: wt.gitCommonDir }, { ...wt, branch: wt.branch }, { deleteBranch: "merged", force: false });
    save(load().filter((p) => p.id !== wt.id));
    return r;
  });
  const TASK_BRANCH = /^ngtr\/task-[a-z0-9-]{1,40}$/;
  handle("code:task-worktree", async (_e, a) => {
    // From the session's folder, a worktree session's too (its branch is then the base).
    const from = { ...project(a.project), unattended: a.unattended === true };
    // A resumed editing subagent goes on on its own branch, and only a subagent's branch can be named.
    const existing = a.branch === undefined ? undefined : String(a.branch);
    if (existing !== undefined && !TASK_BRANCH.test(existing)) throw new ToolError("Only a subagent's branch (ngtr/task-...) can be continued.");
    const name = existing ? existing.slice("ngtr/".length) : `task-${randomUUID().slice(0, 6)}`;
    const top = from.worktreeOf ? project(from.worktreeOf) : from;
    const dir = path.join(os.homedir(), SCRATCH_DIR, ".worktrees", `${top.name.replace(/[^\w.-]+/g, "-").slice(0, 40)}-${top.id.slice(0, 8)}`, name);
    if (existing && load().some((p) => p.branch === existing)) throw new ToolError(`${existing} is checked out in another worktree already.`);
    const w = await createWorktree(from, dir, name, existing);
    const p: StoredProject = {
      id: randomUUID(),
      root: w.root,
      name: from.name,
      network: from.network,
      ...(from.sandbox === true ? { sandbox: true } : {}),
      addedAt: Date.now(),
      worktreeOf: from.id,
      branch: w.branch,
      baseBranch: w.baseBranch,
      gitCommonDir: w.gitCommonDir,
      task: true,
    };
    save([...load(), p]);
    return { project: p.id, branch: w.branch, root: w.root };
  });
  handle("code:helper-worktree", async (_e, a) => {
    // From the lead's folder, a worktree session's too (its branch is then the base, and merges go back into it).
    const from = project(a.project);
    if (from.task) throw new ToolError("A subagent's worktree can't have helpers.");
    const top = from.worktreeOf ? project(from.worktreeOf) : from;
    const name = `helper-${randomUUID().slice(0, 6)}`;
    const dir = path.join(os.homedir(), SCRATCH_DIR, ".worktrees", `${top.name.replace(/[^\w.-]+/g, "-").slice(0, 40)}-${top.id.slice(0, 8)}`, name);
    const w = await createWorktree(from, dir, name);
    const p: StoredProject = {
      id: randomUUID(),
      root: w.root,
      name: from.name,
      network: from.network,
      ...(from.sandbox === true ? { sandbox: true } : {}),
      addedAt: Date.now(),
      worktreeOf: from.id,
      branch: w.branch,
      baseBranch: w.baseBranch,
      gitCommonDir: w.gitCommonDir,
      helper: true,
    };
    save([...load(), p]);
    return p;
  });
  handle("code:helper-merge", async (_e, a) => {
    const { wt, main } = worktreeOf(a.project);
    if (!project(a.project).helper) throw new ToolError("Only a helper session's worktree can be merged this way.");
    const message = String(a.message ?? "").trim().slice(0, 200) || "Helper session's work";
    return mergeHelper(main, wt, message);
  });
  handle("code:task-worktree-done", async (_e, a) => {
    const wt = project(a.project);
    if (!wt.task || !wt.worktreeOf || !wt.branch || !wt.baseBranch) throw new ToolError("This isn't a subagent's worktree.");
    const unattended = a.unattended === true;
    const main = { ...project(wt.worktreeOf), gitCommonDir: wt.gitCommonDir, unattended };
    const message = String(a.message ?? "").trim().slice(0, 200) || "Subagent's work";
    void closeTerminal(wt.id);
    closeConnections(wt.id);
    const r = await finishTaskWorktree(main, { ...wt, branch: wt.branch, baseBranch: wt.baseBranch, unattended }, message);
    save(load().filter((p) => p.id !== wt.id));
    return r;
  });
  handle("code:worktree-status", async (_e, a) => {
    const { wt, main } = worktreeOf(a.project);
    return worktreeStatus(main, wt);
  });
  handle("code:worktree-merge", async (_e, a) => {
    const { wt, main } = worktreeOf(a.project);
    return mergeWorktree(main, wt);
  });
  handle("code:worktree-remove", async (_e, a) => {
    const { wt, main } = worktreeOf(a.project);
    void closeTerminal(wt.id);
    closeConnections(wt.id);
    await removeWorktree(main, wt, { deleteBranch: a.deleteBranch === true, force: a.force === true });
    save(load().filter((p) => p.id !== wt.id));
    return true;
  });

  // Network for commands (docs/product/code.md#turning-the-sandbox-on-or-off). On Windows, off needs the sandbox account
  // and its firewall rule: the first time, asked here in a native dialog, then set up by an administrator (Windows asks).
  handle("code:set-network", async (e, a) => {
    const list = load();
    const p = list.find((x) => x.id === a.project);
    if (!p) throw new ToolError("Unknown project.");
    const on = a.network === true;
    if (!on && !networkOffReady()) {
      const win = windowOf(e);
      const opts = {
        type: "question" as const,
        message: say("networkOffMessage"),
        detail: say("networkOffDetail"),
        buttons: [say("setUp"), say("cancel")],
        defaultId: 0,
        cancelId: 1,
      };
      const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
      if (r.response !== 0) return p;
      const error = await setUpNetworkOff();
      if (error) throw new ToolError(`Network off couldn't be set up: ${error}`);
    }
    // Its worktree sessions follow it.
    for (const x of withWorktrees(list, p.id)) x.network = on;
    save(list);
    return p;
  });

  // The sandbox for a project's commands (docs/product/code.md#turning-the-sandbox-on-or-off), off until turned on.
  // Turning it off again is asked here in a native dialog, so only the user at this window can do it, never the page
  // or the agent on its own.
  // Its worktree sessions follow it; the terminal and the language servers start again with the new setting.
  handle("code:set-sandbox", async (e, a) => {
    const list = load();
    const p = list.find((x) => x.id === a.project);
    if (!p) throw new ToolError("Unknown project.");
    const on = a.sandbox === true;
    if (!on && managedPolicy()?.sandbox === "required") throw new ToolError("Your organization's policy keeps the sandbox on.");
    if (!on && p.sandbox === true) {
      const win = windowOf(e);
      const opts = {
        type: "warning" as const,
        message: say("sandboxOffMessage", { project: p.name }),
        detail: say("sandboxOffDetail"),
        buttons: [say("turnOff"), say("cancel")],
        defaultId: 1,
        cancelId: 1,
      };
      const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
      if (r.response !== 0) return p;
    }
    for (const x of withWorktrees(list, p.id)) {
      if (on) x.sandbox = true;
      else delete x.sandbox;
      void closeTerminal(x.id);
      stopLanguageServers(x.id);
    }
    save(list);
    return p;
  });

  // A file inside the project (by relative path, symlinks resolved), or a ToolError.
  const projectFile = (a: Args): string => {
    const { root, abs } = locate(project(a.project), String(a.path ?? ""));
    if (!existsSync(abs)) throw new ToolError(`${String(a.path)} doesn't exist.`);
    if (!isInside(realpathSync(root), realpathSync(abs))) throw new ToolError(`${String(a.path)} points outside the project folder.`);
    return abs;
  };

  // The user's editors (docs/product/code.md#opening-in-your-editor): which are installed, and opening the project or
  // one of its files in one. Window only: the agent opens nothing in an editor.
  handle("code:editors", async () => installedEditors());
  handle("code:open-editor", async (_e, a) => {
    const target = a.path ? projectFile(a) : project(a.project).root;
    const line = typeof a.line === "number" && Number.isInteger(a.line) && a.line > 0 ? a.line : null;
    await openInEditor(String(a.editor ?? ""), target, line).catch((err: unknown) => {
      throw new ToolError(err instanceof Error ? err.message : String(err));
    });
    return true;
  });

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
  handle("code:project-map", async (_e, a) => projectMap({ ...project(a.project), unattended: a.unattended === true }));
  handle("code:project-checks", async (_e, a) => projectChecks(project(a.project)));
  // A project's .neuralgtr/references.json is approved like its hooks (a worktree shares the approval); yours isn't asked.
  setReferenceApproval(async (at, hash, _text, refs) => {
    const p = project(at.id);
    if (at.unattended) return isTrusted("references", approvedAs(p), hash);
    return approveFile(null, "references", approvedAs(p), hash, {
      message: say("referencesMessage", { project: p.name }),
      detail: say("referencesDetail", { list: approvalDetail(refs) }),
      allow: say("allow"),
    });
  });
  handle("code:references", async (_e, a) => {
    const p = project(a.project);
    return referencesForPrompt({ ...p, unattended: a.unattended === true, approvedRoot: approver(p).root });
  });
  // What an automation did without because the user hasn't approved it (docs/product/code.md#what-a-run-starts-by-itself).
  handle("code:unapproved", async (_e, a) => {
    const from = project(a.project);
    const p = { ...from, unattended: true, approvedRoot: approver(from).root };
    const { project: hooks } = await loadHooks(p.root);
    return {
      hooks: !!hooks && !hooks.error && hooks.hooks.length > 0 && !isTrusted("hooks", approvedAs(p), hooks.hash),
      hooksChanged: isChanged("hooks", approvedAs(p), hooks?.hash ?? null),
      servers: await unapprovedServers(forMcp(p)),
      references: (await listReferences(p)).unapproved,
    };
  });
  // The project's files for the composer's `@` menu (docs/product/code.md#mentions).
  handle("code:files", async (_e, a) => projectFiles(project(a.project)));
  // Skills and custom slash commands (docs/product/code.md#skills-and-slash-commands), read fresh each time.
  // Without a project (chats, Settings → Skills) only your own skills count: ~/.neuralgtr/skills and ~/.agents/skills.
  const skillHost = (a: Args): Project => (a.project ? project(a.project) : { root: path.join(app.getPath("userData"), "no-project"), network: false });
  handle("code:custom", async (_e, a) => {
    const p = skillHost(a);
    const own = await listCustom(p);
    const on = pluginCommands(await pluginsOn(a.project ? project(a.project) : null));
    return { commands: [...own.commands, ...on], skills: [...own.skills, ...(a.project ? connectedSkills(project(a.project).id) : []).map((s) => ({ ...s, source: "mcp" as const }))] };
  });
  handle("code:agents", async (_e, a) => listAgents(skillHost(a)));
  handle("code:skill-load", async (_e, a) => skillTool(skillHost(a), { name: String(a.name ?? ""), file: typeof a.file === "string" ? a.file : undefined }));
  handle("code:command", async (_e, a) => commandText(project(a.project), String(a.name ?? "")));
  // A command run with its arguments (docs/product/code.md#custom-commands): its !`…` blocks run like the agent's
  // commands (in the sandbox when it is on), a project's only once its file is approved here, per command and text.
  handle("code:command-run", async (e, a) => {
    const p = project(a.project);
    const name = String(a.name ?? "");
    const args = String(a.args ?? "").slice(0, 10_000);
    // `<plugin>:<command>`: a turned-on plugin's prompt; a command's own file can't have such a name.
    if (name.includes(":")) {
      const found = pluginCommand(await pluginsOn(p), name, args);
      if (!found) throw new ToolError(`No command /${name}.`);
      return found;
    }
    return runCommandFile(p, name, args, {
      approve: (text) =>
        approveFile(e, "command", `${approvedAs(p)}:${name}`, hooksHash(text), {
          message: say("commandMessage", { name }),
          detail: say("commandDetail", { file: path.join(".neuralgtr", "commands", `${name}.md`), text }),
          allow: say("run"),
        }),
      run: (command) => commandBlock(p, command),
    });
  });
  // Managing skills from the Inspector and the / menu. Import and export go through native dialogs, so the page
  // never names a path; a project skill lands in the project's .neuralgtr/skills, yours in ~/.neuralgtr/skills.
  const scopeOf = (a: Args): Scope => (a.scope === "user" || !a.project ? "user" : "project");
  handle("code:skill-get", async (_e, a) => getSkill(skillHost(a), String(a.name ?? "")));
  handle("code:skill-save", async (_e, a) =>
    saveSkill(skillHost(a), {
      scope: scopeOf(a),
      name: String(a.name ?? ""),
      description: String(a.description ?? ""),
      body: String(a.body ?? ""),
      previous: typeof a.previous === "string" ? a.previous : undefined,
    }),
  );
  handle("code:skill-delete", async (_e, a) => deleteSkill(skillHost(a), String(a.name ?? ""), scopeOf(a)));
  handle("code:skill-import", async (e, a) => {
    const p = skillHost(a);
    const win = windowOf(e);
    const folder = a.kind === "folder";
    const opts = {
      title: folder ? "Import a skill folder" : "Import a skill",
      properties: folder ? (["openDirectory"] as const) : (["openFile"] as const),
      filters: folder ? undefined : [{ name: "Skill (.zip)", extensions: ["zip"] }],
    };
    const r = win ? await dialog.showOpenDialog(win, { ...opts, properties: [...opts.properties] }) : await dialog.showOpenDialog({ ...opts, properties: [...opts.properties] });
    const chosen = r.filePaths[0];
    if (r.canceled || !chosen) return null;
    const files = folder ? await folderFiles(chosen) : readZip(readFileSync(chosen));
    return installSkill(p, scopeOf(a), files);
  });
  handle("code:skill-export", async (e, a) => {
    const p = skillHost(a);
    const name = String(a.name ?? "");
    const zip = await exportSkill(p, name);
    const win = windowOf(e);
    const opts = { title: say("exportSkill"), defaultPath: path.join(app.getPath("downloads"), `${name}.zip`), filters: [{ name: "Zip", extensions: ["zip"] }] };
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    writeFileSync(r.filePath, zip);
    shell.showItemInFolder(r.filePath);
    return r.filePath;
  });
  // Skill catalogs (docs/product/code.md#skill-catalogs): only the window adds, refreshes or removes one, never
  // the agent host. Installing or updating asks here, in a native dialog, for the exact index.
  const catalogPaths = { state: path.join(app.getPath("userData"), "skill-catalogs.json"), skills: path.join(os.homedir(), ".neuralgtr", "skills") };
  const askCatalog = (e: IpcMainInvokeEvent | null) => async (t: { message: string; detail: string; allow: string }) => {
    const win = windowOf(e);
    const opts = { type: "warning" as const, message: t.message, detail: t.detail.slice(0, 4000), buttons: [t.allow, say("cancel")], defaultId: 1, cancelId: 1, noLink: true };
    return (win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)).response === 0;
  };
  handle("code:catalogs", async () => readCatalogs(catalogPaths));
  handle("code:catalog-add", async (e, a) => addCatalog(catalogPaths, String(a.url ?? ""), askCatalog(e)));
  handle("code:catalog-refresh", async (e, a) => {
    const url = String(a.url ?? "");
    if (!(await readCatalogs(catalogPaths)).some((c) => c.url === url)) throw new ToolError("No such catalog.");
    return refreshCatalog(catalogPaths, url, askCatalog(e));
  });
  handle("code:catalog-remove", async (_e, a) => removeCatalog(catalogPaths, String(a.url ?? "")));
  // Checked in the background once a day; an update found then waits for approval in Settings → Skills.
  void refreshDue(catalogPaths);
  setInterval(() => void refreshDue(catalogPaths), 60 * 60 * 1000).unref();
  // AGENTS.md files in the folders between the root and a path the agent touched.
  handle("code:nested-instructions", async (_e, a) => nestedInstructions(project(a.project), String(a.path ?? "")));

  // Code sessions on a cloud computer (docs/product/cloud-coding.md#sessions-on-the-cloud-computer; cloud.ts). Starting
  // and stopping are the window's only: a run costs money and starts after the notice. The agent host only sends a
  // session's tool calls (HOST_CHANNELS), which reach that session's cloud computer or are refused.
  handle("code:cloud-status", async () => cloudStatus());
  handle("code:cloud-source", async (_e, a) => cloudSource(project(a.project)));
  handle("code:cloud-start", async (_e, a) => cloudStart(a));
  handle("code:cloud-stop", async (_e, a) => cloudStop(a));
  handle("code:cloud-tool", async (_e, a) => cloudTool(a));

  handle("code:tool", async (e, a) => {
    const p = project(a.project);
    const name = String(a.name);
    if (!isTool(name)) throw new ToolError(`Unknown tool ${name}.`);
    // Told to the model: it should stop and ask, since only the user can say where the folder went.
    if (!isDirectory(p.root)) {
      throw new ToolError(
        `The project's folder ${p.root} isn't there any more: it was moved, renamed or deleted. Nothing in it can be read or run. Stop and ask the user to find it: the bar at the top of this session has **Find folder…**, or they can open the folder again as a project.`,
      );
    }
    const callId = typeof a.callId === "string" ? a.callId : randomUUID();
    const ctl = new AbortController();
    running.set(callId, ctl);
    const args = (a.args && typeof a.args === "object" ? a.args : {}) as Args;
    try {
      // Hooks (docs/product/code.md#hooks), unless turned off in Settings → Code.
      const at = { ...p, secrets: secrets.env(a.session), unattended: a.unattended === true, approvedRoot: approver(p).root };
      const hooks = a.hooks === false ? [] : await activeHooks(e, at);
      return await runTool(at, hooks, name, args, ctl.signal, { format: a.format !== false, diagnostics: a.diagnostics !== false });
    } finally {
      running.delete(callId);
    }
  });

  // Typed in the session's masked box (docs/product/code.md#secrets): from the app's own window only, never the agent
  // host or a paired device.
  handle("code:secret-offer", async (e, a) => {
    if (!e) throw new ToolError("Not allowed.");
    secrets.offer(String(a.session ?? ""), String(a.callId ?? ""), a.name, a.value);
    return true;
  });
  handle("code:secret-take", async (_e, a) => secrets.take(String(a.session ?? ""), String(a.callId ?? ""), a.name));
  handle("code:secret-forget", async (_e, a) => {
    secrets.forget(String(a.session ?? ""));
    return true;
  });

  // Automations that run a command or a script (docs/product/code.md#automations-that-run-a-command).
  const automationCommand = async (a: Args): Promise<{ p: StoredProject; c: AutomationCommand }> => {
    const p = project(a.project);
    const main = p.worktreeOf ? project(p.worktreeOf) : p;
    const automation = String(a.automation ?? "");
    if (!/^[\w-]{1,64}$/.test(automation)) throw new ToolError("Unknown automation.");
    if (a.script !== undefined) {
      // Always the project's own file, also for a run in a worktree, which may not have it.
      const s = await readScript(main.root, a.script);
      return { p, c: { automation, project: main.id, root: main.root, command: s.text, script: s.script } };
    }
    const problem = commandProblem(a.command);
    if (problem) throw new ToolError(problem);
    return { p, c: { automation, project: main.id, root: main.root, command: a.command as string } };
  };
  handle("code:automation-approve", async (e, a) => {
    const { p, c } = await automationCommand(a);
    checkPolicy("run_command", { command: c.script ? scriptLine(c.script) : c.command });
    if (c.script) await (await scriptRun(c.script, c.command, process.platform)).done();
    const boxed = sandboxed(p);
    if (enoughFor(c, boxed).some((h) => isTrusted("automation", c.automation, h))) return true;
    const name = String(a.name ?? "").slice(0, 80);
    const detail = (content: string) =>
      c.script
        ? say("automationScriptDetail", { script: c.script, content, folder: c.root, sandbox: boxed ? "on" : "off" })
        : say("automationDetail", { command: content, folder: c.root, sandbox: boxed ? "on" : "off" });
    const lines = c.command.split("\n").length;
    // Too long to show whole: it is opened as plain text, and only then can it be allowed.
    let copy: string | null = null;
    const read = {
      label: say("readItAll"),
      detail: detail(say("openedToRead", { lines })),
      open: async () => {
        copy = await mkdtemp(path.join(os.tmpdir(), "neuralgtr-read-"));
        const file = path.join(copy, "automation.txt");
        await writeFile(file, c.command, { mode: 0o600 });
        const err = await shell.openPath(file);
        if (err) throw new ToolError(`Couldn't open the text to read it: ${err}`);
      },
    };
    const whole = fitsDialog(c.command);
    return approveFile(
      e,
      "automation",
      c.automation,
      approvalHash(c, boxed),
      {
        message: c.script ? say("automationScriptMessage", { name }) : say("automationMessage", { name }),
        detail: detail(whole ? c.command : say("tooLongToShow", { lines })),
        allow: c.script ? say("automationScriptAllow") : say("automationAllow"),
        ...(whole ? {} : { read }),
      },
      true,
    ).finally(() => copy && void rm(copy, { recursive: true, force: true }).catch(() => undefined));
  });
  handle("code:automation-run", async (e, a) => {
    const { p, c } = await automationCommand(a);
    if (c.script) checkPolicy("run_command", { command: scriptLine(c.script) });
    if (!enoughFor(c, sandboxed(p)).some((h) => isTrusted("automation", c.automation, h)))
      throw new ToolError(`This ${c.script ? "script" : "command"} isn't the one you approved for the automation (the ${c.script ? "file" : "command"}, the folder or the sandbox changed). Open the automation and save it to approve it again.`);
    const callId = typeof a.callId === "string" ? a.callId : randomUUID();
    const ctl = new AbortController();
    running.set(callId, ctl);
    // Ended a little before a command would move to the background: nothing stays running after an unattended run.
    const timer = setTimeout(() => ctl.abort(), AUTOMATION_COMMAND_MS);
    try {
      const hooks = a.hooks === false ? [] : await activeHooks(e, { ...p, unattended: true });
      const run = c.script ? await scriptRun(c.script, c.command, process.platform) : { command: c.command, done: async () => undefined };
      try {
        return await runTool(p, hooks, "run_command", { command: run.command, timeout_ms: 600_000 }, ctl.signal, { format: false, diagnostics: false });
      } finally {
        await run.done();
      }
    } finally {
      clearTimeout(timer);
      running.delete(callId);
    }
  });
  handle("code:automation-forget", async (_e, a) => {
    forget("automation", String(a.automation ?? ""));
    return true;
  });
  // Automations an MCP server's events start (docs/product/code.md#automations-started-by-an-mcp-server).
  const watcher = automationWatcher((w, onChange, signal, ready) => watchServer(forMcp(project(w.project)), w, onChange, signal, ready));
  handle("code:automation-watch", async (_e, a) => watcher.set(a.watches));
  handle("code:automation-events", async () => watcher.next());

  // turn_end hooks, when the agent ends its turn. One that exits 2 sends its output back to the agent, which goes on.
  handle("code:hooks-turn-end", async (e, a) => {
    const p = { ...project(a.project), unattended: a.unattended === true };
    return turnEndHooks(p, await activeHooks(e, p), String(a.reply ?? ""));
  });

  // Hooks for Settings → Code (yours, saved to ~/.neuralgtr/hooks.json) and the Inspector (a project's, read only here).
  handle("code:hooks", async (_e, a) => {
    const p = a.project ? project(a.project) : null;
    const files = await loadHooks(p?.root ?? null);
    return {
      user: files.user,
      userError: files.userError ?? null,
      project: files.project ? { hooks: files.project.hooks, error: files.project.error ?? null, trusted: !!p && isTrusted("hooks", approvedAs(p), files.project.hash) } : null,
      changed: !!p && isChanged("hooks", approvedAs(p), files.project?.hash ?? null),
    };
  });
  handle("code:hooks-save-user", async (_e, a) => {
    const hooks = parseHooks(JSON.stringify({ hooks: Array.isArray(a.hooks) ? a.hooks : [] }));
    mkdirSync(path.dirname(userHooksPath()), { recursive: true });
    writeFileSync(userHooksPath(), hooksJson(hooks));
    return hooks;
  });
  // Forgets the approval of a project's hooks, so they're asked about again.
  handle("code:hooks-untrust", async (_e, a) => {
    forget("hooks", approvedAs(project(a.project)));
    return true;
  });

  // MCP servers (docs/product/code.md#mcp-servers): tools from yours and the project's approved .neuralgtr/mcp.json and .mcp.json.
  handle("code:mcp-tools", async (e, a) => projectTools(e, forMcp(project(a.project), a.unattended === true)));
  handle("code:mcp-call", async (e, a) => {
    const p = project(a.project);
    const name = String(a.name);
    const args = (a.args && typeof a.args === "object" ? a.args : {}) as Args;
    checkPolicy(name, args);
    const callId = typeof a.callId === "string" ? a.callId : randomUUID();
    const ctl = new AbortController();
    running.set(callId, ctl);
    try {
      const hooks = a.hooks === false ? [] : await activeHooks(e, { ...p, unattended: a.present === false });
      const notes: string[] = [];
      for (const r of await runHooks(p, hooks, "before_tool", { tool: name, args }, ctl.signal)) {
        if (blocks(r)) throw new ToolError(`A hook blocked this call.\n${hookNote(r)}`);
        if (r.code !== 0) notes.push(hookNote(r));
      }
      // An automation run says no one is there (`present: false`): a server's form is then declined, not shown.
      // The Code session's id goes to the server in `_meta`, for its own logs; only an id of the host's own shape.
      const session = typeof a.session === "string" && /^[\w-]{1,100}$/.test(a.session) ? a.session : undefined;
      const out = await callMcpTool(p, name, args, ctl.signal, a.present !== false, session);
      for (const r of await runHooks(p, hooks, "after_tool", { tool: name, args, output: out.output.slice(0, 20_000) }, ctl.signal)) if (r.code !== 0) notes.push(hookNote(r));
      return notes.length ? { ...out, output: `${out.output}\n\n${notes.join("\n\n")}` } : out;
    } finally {
      running.delete(callId);
    }
  });
  // A skill of one of the project's MCP servers (docs/product/code.md#skills-from-mcp-servers), approved here first.
  handle("code:mcp-skill", async (e, a) => {
    checkPolicy("skill", { name: a.name });
    await sameHooks(a);
    return mcpSkill(e, forMcp(project(a.project)), a.name, typeof a.file === "string" && a.file ? a.file : undefined, a.present !== false);
  });
  // Your MCP servers in chats (docs/product/code.md#mcp-servers-in-chats): no project, no hooks. A tool the server
  // doesn't mark read-only is asked about in a native dialog on every call; the page can't skip it.
  handle("chat:mcp-tools", async () => chatTools());
  handle("chat:mcp-call", async (e, a) => {
    const name = String(a.name);
    const args = (a.args && typeof a.args === "object" && !Array.isArray(a.args) ? a.args : {}) as Args;
    checkPolicy(name, args);
    if (!(await mcpAllowed(e, name, chatToolReadOnly(name), () => chatCallQuestion(name, args)))) throw new ToolError("The user didn't allow this. Ask them what to do instead.");
    const callId = typeof a.callId === "string" ? a.callId : randomUUID();
    const ctl = new AbortController();
    running.set(callId, ctl);
    try {
      return await callChatTool(name, args, ctl.signal);
    } finally {
      running.delete(callId);
    }
  });
  // MCP Apps (docs/product/code.md#mcp-apps): a server's own page in the conversation. The switch is one for chats and
  // Code; changing it starts the servers again, since what they offer depends on it.
  handle("code:mcp-apps", async (_e, a) => {
    if (typeof a.on === "boolean" && a.on !== mcpAppsOn()) {
      setMcpApps(a.on);
      closeConnections();
    }
    return { on: mcpAppsOn() };
  });
  app.on("web-contents-created", (_e, contents) => keepFramesInPlace(contents));
  const appPlace = (a: Args) => (a.project === "@chats" ? chatProject() : project(a.project));
  // The page of a call's app, or (`read`) a resource that app asks its server for. Window only.
  // `start`: the user asked to connect to its server first, for a conversation opened again.
  handle("code:mcp-app", async (e, a) => {
    if (typeof a.read === "string") return readForApp(appPlace(a), String(a.name), a.read);
    declinedApps.delete(`${String(a.project)}:${String(a.name)}`);
    if (a.start === true && mcpAppsOn()) await (a.project === "@chats" ? chatTools() : projectTools(e, forMcp(project(a.project))));
    return openApp(appPlace(a), String(a.name));
  });
  // A tool call an app makes. In a session it comes through the agent host, which has its rules; a chat's from the window.
  const appToolCall = async (e: IpcMainInvokeEvent | null, p: ReturnType<typeof chatProject>, a: Args, hooked: StoredProject | null) => {
    const origin = String(a.name);
    const args = (a.args && typeof a.args === "object" && !Array.isArray(a.args) ? a.args : {}) as Args;
    const call = appCall(p, origin, String(a.tool));
    checkPolicy(call.name, args);
    const from = `${p.id}:${origin}`;
    const allowed = await inTurn(async () => {
      const no = declinedApps.get(from) ?? 0;
      if (no >= APP_DECLINES) return false;
      const ok = await mcpAllowed(e, call.name, call.readOnly, () => appCallQuestion(call.server, String(a.tool), args));
      if (!ok) declinedApps.set(from, no + 1);
      return ok;
    });
    if (!allowed) throw new ToolError("The user didn't allow this.");
    const signal = AbortSignal.timeout(5 * 60_000);
    if (!hooked) return call.run(args, signal);
    const hooks = await activeHooks(e, hooked);
    for (const r of await runHooks(hooked, hooks, "before_tool", { tool: call.name, args }, signal)) if (blocks(r)) throw new ToolError(`A hook blocked this call.\n${hookNote(r)}`);
    const out = await call.run(args, signal);
    await runHooks(hooked, hooks, "after_tool", { tool: call.name, args, output: JSON.stringify(out).slice(0, 20_000) }, signal);
    return out;
  };
  handle("code:mcp-app-call", async (e, a) => {
    const p = project(a.project);
    // `find`: the name the session's rules know the tool by, and whose rules (a worktree has its project's), before
    // anything is asked or run.
    if (a.find === true) return { name: appCall(p, String(a.name), String(a.tool)).name, rules: p.worktreeOf ?? p.id };
    // Hooks turned off in Settings are only turned off: the project's folder still names the call's project.
    return appToolCall(e, p, a, a.hooks === false ? null : p);
  });
  handle("chat:mcp-app-call", async (e, a) => appToolCall(e, chatProject(), a, null));
  handle("code:mcp-servers", async (_e, a) => listServers(a.project ? forMcp(project(a.project)) : null));
  // OAuth sign-ins (docs/product/code.md#signing-in-to-mcp-servers): window only, the user clicks Sign in. The
  // server is named, its address read from the saved settings.
  handle("code:mcp-sign-in", async (_e, a) => {
    await signInServer(a.project ? forMcp(project(a.project)) : null, String(a.name ?? ""), a.signOut === true);
    return true;
  });
  // Where one of your remote servers is kept: here, in the account, or there with its sign-in
  // (docs/product/connectors.md#where-a-connector-is-kept). The page names it; the sign-in never passes through it.
  handle("code:mcp-place", async (_e, a) => setServerPlace(String(a.name ?? ""), a.place));
  watchServersInAccount();
  // A server's input form (elicitation), shown in the app window; the first window to answer wins.
  setFormAsker(askForm);
  handle("mcp:form-answer", async (_e, a) => {
    const f = forms.get(String(a.id ?? ""));
    if (!f) throw new ToolError("That form was already answered or closed.");
    const action = a.action === "accept" ? "accept" : a.action === "decline" ? "decline" : "cancel";
    // Checked here against the form the server sent, whatever the page shows.
    const answer: FormAnswer = action === "accept" ? { action, content: checkFormAnswer(f.form, a.content) } : { action };
    f.resolve(answer);
    return true;
  });
  handle("code:mcp-save-user", async (_e, a) => saveUserServers(a.servers));
  handle("code:mcp-untrust", async (_e, a) => {
    const p = forMcp(project(a.project));
    untrustProject(p);
    for (const x of withWorktrees(load(), p.approvedAs)) closeConnections(x.id);
    return true;
  });
  handle("code:mcp-restart", async (_e, a) => {
    closeConnections(a.project ? project(a.project).id : undefined);
    return true;
  });

  // The agent's browser (docs/product/code.md#the-agent-browser): the project's files, this computer's servers and websites, each new site
  // asked about (browser.ts).
  handle("code:browser", async (_e, a) => {
    const p = project(a.project);
    const args = (a.args && typeof a.args === "object" && !Array.isArray(a.args) ? a.args : {}) as Args;
    checkPolicy(String(a.name ?? ""), args);
    await sameHooks(a);
    if (a.find === true) return scriptPage(p, args);
    const asked = a.page as { tab?: unknown; url?: unknown } | undefined;
    return browserTool(p, String(a.name ?? ""), args, asked ? { tab: String(asked.tab), url: String(asked.url) } : undefined);
  });
  // The Inspector's Browser panel: docks the page over the panel, and the user's own back, forward, reload, address
  // and close. From an app window only (not the agent host, not a paired device).
  setBrowserEmitter((s) => {
    for (const w of appWindows()) w.webContents.send("code:browser-state", s);
  });
  handle("code:browser-view", async (e, a) => {
    const win = e ? BrowserWindow.fromWebContents(e.sender) : null;
    const op = parseViewOp(a);
    if (!win || !op) throw new ToolError("Not a browser panel request.");
    // Settings → Browser: the profile and every project's sites, with no project of its own.
    if (a.project === undefined) return browserSettings(win, op, (id) => load().find((p) => p.id === id)?.name);
    return browserView(project(a.project), win, op);
  });

  // The terminal (docs/product/code.md#terminal): one sandboxed shell per project; output goes to every app window.
  const emitTerminal = (project: string, added: string, s: TerminalState) => {
    const ev = { project, added, busy: s.busy, alive: s.alive, cwd: s.cwd, code: s.code, screen: s.screen ?? null };
    for (const w of BrowserWindow.getAllWindows()) if (isAppUrl(w.webContents.getURL())) w.webContents.send("code:terminal", ev);
  };
  setTerminalEmitter(emitTerminal);
  handle("code:terminal-open", async (_e, a) => openTerminal(project(a.project)));
  handle("code:terminal-state", async (_e, a) => terminalState(project(a.project).id));
  handle("code:terminal-input", async (_e, a) => {
    await terminalInput(project(a.project).id, String(a.line ?? ""));
    return true;
  });
  // Keys as a terminal sends them, for a full-screen program in a real terminal; and the panel's size in characters.
  handle("code:terminal-keys", async (_e, a) => {
    await terminalKeys(project(a.project).id, String(a.data ?? ""));
    return true;
  });
  handle("code:terminal-resize", async (_e, a) => {
    const cols = Number(a.cols);
    const rows = Number(a.rows);
    if (!Number.isFinite(cols) || !Number.isFinite(rows)) throw new ToolError("A terminal size is a number of columns and rows.");
    await terminalResize(project(a.project).id, cols, rows);
    return true;
  });
  handle("code:terminal-interrupt", async (_e, a) => {
    await terminalInterrupt(project(a.project).id);
    return true;
  });
  handle("code:terminal-clear", async (_e, a) => {
    await terminalClear(project(a.project).id);
    return true;
  });
  handle("code:terminal-close", async (_e, a) => {
    await closeTerminal(project(a.project).id);
    return true;
  });

  // Settings -> Chat -> Allowed without asking (docs/product/code.md#remembered-approvals): the list, and removing one
  // so it is asked again.
  handle("approvals:list", async () => remembered());
  handle("approvals:forget", async (_e, a) => {
    const r = remembered();
    if (a.kind === "commands") {
      const v = (a.value ?? {}) as { command?: unknown; cwd?: unknown };
      if (typeof v.command !== "string" || typeof v.cwd !== "string") throw new ToolError("Not a remembered approval.");
      return setRemembered({ ...r, commands: r.commands.filter((c) => !(c.command === v.command && c.cwd === v.cwd)) });
    }
    const kind = a.kind === "folders" || a.kind === "tools" || a.kind === "files" ? a.kind : null;
    if (!kind || typeof a.value !== "string") throw new ToolError("Not a remembered approval.");
    return setRemembered({ ...r, [kind]: r[kind].filter((x) => x !== a.value) });
  });

  // Computer access (docs/product/code.md#computer-access): the user answers a native dialog for every call,
  // here in the main process, so nothing in the page (a prompt injection, a bad reply) can skip the question.
  // Reading a folder, the extras, an exact command in a folder and an exact file to write may be remembered
  // (Settings -> Chat -> Allowed without asking); anything else is asked every time.
  handle("computer:tool", async (e, a) => {
    const name = String(a.name);
    const args = (a.args && typeof a.args === "object" ? a.args : {}) as Args;
    // Screen control (docs/product/code.md#screen-control) decides in screen.ts: the setup, refused apps, and the
    // native questions when the user turned them on.
    if (SCREEN_TOOLS.has(name)) {
      checkPolicy(name, args);
      return screenTool(name, args);
    }
    if (!COMPUTER_TOOLS.has(name)) throw new ToolError(`Unknown tool ${name}.`);
    checkPolicy(name, args);
    // The desktop extras act on no path; all but notify are asked about too.
    if (EXTRA_TOOLS.has(name)) {
      if (name !== "notify" && !remembered().tools.includes(`extra:${name}`)) {
        const { message, detail } = approvalText(name, args, "");
        const win = windowOf(e);
        const opts = {
          type: "warning" as const,
          message,
          detail,
          buttons: [say("allow"), say("dontAllow")],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
          ...(REMEMBERABLE_EXTRAS.has(name) ? { checkboxLabel: say("dontAskThis"), checkboxChecked: false } : {}),
        };
        const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
        if (r.response !== 0) throw new ToolError("The user didn't allow this. Ask them what to do instead.");
        if (r.checkboxChecked && REMEMBERABLE_EXTRAS.has(name)) remember("tools", `extra:${name}`);
      }
      return runExtraTool(name, args);
    }
    const fallback = a.project ? project(a.project).root : os.homedir();
    const target = await computerTarget(name, args, fallback);
    const reading = name === "read_computer_file" || name === "list_computer_dir";
    const folder = name === "read_computer_file" ? path.dirname(target) : target;
    const command = name === "run_terminal" ? String(args.command ?? "") : "";
    const known = name === "run_terminal" ? rememberedCommand(remembered(), command, target) : undefined;
    let credentials = known?.keys ?? false;
    const skip =
      (reading && remembered().folders.some((d) => isInside(d, target))) ||
      !!known ||
      (name === "write_computer_file" && remembered().files.includes(target));
    if (!skip) {
      const { message, detail } = approvalText(name, args, target);
      const checkbox = reading
        ? say("dontAskFolder", { folder })
        : name === "run_terminal" && sandboxCovers(computerPolicy(os.homedir()))
          ? say("useKeys")
          : undefined;
      // A command or a write can be allowed for good, but only that exact command in that folder, or that exact file
      // (Settings -> Chat -> Allowed without asking removes it).
      const always = name === "run_terminal" ? say("alwaysRun") : name === "write_computer_file" ? say("alwaysWrite") : null;
      const buttons = [name === "run_terminal" ? say("run") : say("allow"), ...(always ? [always] : []), say("dontAllow")];
      const win = windowOf(e);
      const opts = {
        type: "warning" as const,
        message,
        detail,
        buttons,
        defaultId: buttons.length - 1,
        cancelId: buttons.length - 1,
        noLink: true,
        ...(checkbox ? { checkboxLabel: checkbox, checkboxChecked: false } : {}),
      };
      const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
      if (r.response === buttons.length - 1) throw new ToolError("The user didn't allow this. Ask them what to do instead.");
      if (reading && r.checkboxChecked) remember("folders", folder);
      credentials = name === "run_terminal" && r.checkboxChecked;
      if (always && r.response === 1) {
        if (name === "write_computer_file") remember("files", target);
        else if (!rememberedCommand(remembered(), command, target))
          setRemembered({ ...remembered(), commands: [...remembered().commands, { command, cwd: target, keys: credentials }] });
      }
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

  handle("screen:status", async () => screenStatus());
  // A reply or turn that used the screen tools ended (docs/product/code.md#screen-control). It only ever ends control.
  handle("screen:done", async () => {
    screenTurnEnded();
    return true;
  });
  // The window's screen control setup and settings (docs/product/code.md#screen-control). Not for the agent host.
  handle("screen:permissions", async () => {
    await refresh();
    return screenPermissions();
  });
  handle("screen:open-settings", async (_e, a) => {
    if (a.pane !== "accessibility" && a.pane !== "screen-recording") throw new ToolError("Unknown settings pane.");
    await openScreenSettings(a.pane);
    return true;
  });
  handle("screen:settings", async () => screenSettings());
  handle("screen:set-settings", async (_e, a) => {
    if (typeof a.ask !== "boolean") throw new ToolError("ask must be true or false.");
    const access = SCREEN_ACCESS.find((x) => x === a.access);
    if (!access) throw new ToolError("access must be unset, allowed or denied.");
    return setScreenSettings({ ask: a.ask, access });
  });
  handle("screen:restart", async () => {
    // Only for the setup: macOS applies a new Screen Recording grant after a restart.
    if (process.platform !== "darwin") throw new ToolError("Restarting is only needed on macOS.");
    setTimeout(restartForScreenControl, 100);
    return true;
  });
  // The live view's Show window (docs/product/code.md#the-live-view): only the window the view shows now.
  handle("screen:show-app", async () => {
    await showLiveApp();
    return true;
  });

  handle("code:abort", async (_e, a) => {
    running.get(String(a.callId))?.abort();
    return true;
  });
  // Background commands of a project that ended since the agent last heard (lines for the model, each once).
  handle("code:background-list", async (_e, a) => backgroundRunning(project(a.project)));
  handle("code:background-ended", async (_e, a) => backgroundEnded(project(a.project)));

  handle("code:checkpoint", async (_e, a) => snaps.takeAll(projectRoots(project(a.project)), String(a.label ?? "checkpoint")));
  handle("code:restore", async (_e, a) => snaps.restoreAll(projectRoots(project(a.project)), String(a.id)));
  handle("code:diff-since", async (_e, a) => snaps.diffSinceAll(projectRoots(project(a.project)), String(a.id)));
  handle("code:commit", async (_e, a) => gitCommit(project(a.project), String(a.message ?? "")));
}

/** Stops every running agent command (the app is quitting). */
/** Forms waiting for the user, by id. */
const forms = new Map<string, { form: FormRequest; resolve: (a: FormAnswer) => void }>();
const appWindows = () => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && isAppUrl(w.webContents.getURL()));

/** Shows an MCP server's form in the app's windows and waits for the answer; declined when no window is open. */
function askForm(server: string, form: FormRequest, signal: AbortSignal): Promise<FormAnswer> {
  const wins = appWindows();
  if (!wins.length) return Promise.resolve({ action: "decline" });
  const id = randomUUID();
  return new Promise<FormAnswer>((resolve) => {
    const done = (a: FormAnswer) => {
      if (!forms.delete(id)) return;
      signal.removeEventListener("abort", stop);
      for (const w of appWindows()) w.webContents.send("mcp:form", { id, closed: true });
      resolve(a);
    };
    const stop = () => done({ action: "cancel" });
    forms.set(id, { form, resolve: done });
    signal.addEventListener("abort", stop, { once: true });
    for (const w of wins) w.webContents.send("mcp:form", { id, server, message: form.message, fields: form.fields });
    const w = wins.find((x) => x.isFocused()) ?? wins[0];
    if (w.isMinimized()) w.restore();
    w.show();
  });
}

export function stopAllCommands(): void {
  for (const c of running.values()) c.abort();
  stopAllBackground();
  // Terminals keep running for the next launch (docs/product/code.md#terminal).
  detachAllTerminals();
  closeBrowser();
  closeConnections();
  stopLanguageServers();
  stopScreenControl();
  stopAppControl();
}
