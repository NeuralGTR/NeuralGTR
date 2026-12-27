"use client";

/**
 * NeuralGTR Code's sessions (docs/product/code.md): many at once, each tied to a project
 * folder, running in the background while you look at another one. The page is a client of the agent host
 * (lib/agent/host.ts, docs/product/agent-host.md): it sends protocol commands and keeps its view by folding the
 * host's events into it. In the desktop app the host runs in its background process, so turns outlive the window and
 * sessions are kept in the app's data folder; elsewhere it runs in this page with sessions in IndexedDB. A checkpoint of the folder is taken before every message, so any turn can be rewound.
 */

import type { Attachment } from "@/types/chat";
import type { ConnectorPlace } from "@/lib/connectors/account";
import { useSyncExternalStore } from "react";

import { track } from "@/lib/analytics/client";
import { streamCompletion } from "@/lib/chat/api-client";
import { describeAttachments } from "@/lib/chat/image-describe";
import { codeCall, desktopBridge, desktopCall, onDesktopEvent, type CodeProject, type ToolRunResult } from "@/lib/desktop/desktop-bridge";
import { deviceKeysReady } from "@/lib/desktop/device-keys";
import { onDeviceConnections, providerHeaders } from "@/lib/models/device-providers";
import { PROVIDERS_HEADER } from "@/lib/models/providers";
import { SEARCH_HEADER } from "@/lib/search/backends";
import { onDeviceSearchBackend } from "@/lib/search/device-search";
import { runWebTool } from "@/lib/tools/web-tools";

import type { AgentFile } from "./agents";
import type { AutomationInput } from "./automations";
import { builtInSkill, type CustomList } from "./commands";
import { codeSettings, onCodeSettings } from "./code-settings";
import { onSkillsOff, skillsOff } from "./skill-settings";
import type { AgentClient } from "./sdk";
import { createHost, type AgentHost } from "./host";
import { newId, type AgentItem } from "./loop";
import { attentionWatcher } from "./attention";
import { announceInPage } from "./attention-client";
import { onRules, readRules, writeRules } from "./project-rules";
import { applyEvent, emptyView, type Approval, type CodeSession, type CommandRun, type HostEvent, type HostView, type RewindRestore, type RunContext } from "./protocol";
import type { Mode } from "./tools";
import type { WorkspaceContext } from "@/lib/chat/projects";

export type { Approval, CodeSession, CommandRun, RewindRestore, RunContext } from "./protocol";

// ---- storage (IndexedDB) ----

const DB = "neuralgtr-code";
const STORE = "sessions";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no IndexedDB"));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void): Promise<unknown> {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

// ---- the host and this page's view of it ----

/** What the page needs from a host, wherever it runs. */
type Link = Pick<AgentHost, "handle" | "load"> & {
  /** Shows its sessions again after the page worked in another computer; without it, `load` does. */
  resume?: () => Promise<void>;
};

let view: HostView = emptyView();
const listeners = new Set<() => void>();
const setView = (next: HostView) => {
  if (next === view) return;
  view = next;
  listeners.forEach((fn) => fn());
};

/** The host in this page (turns stop when the window closes). Sessions in IndexedDB. */
function pageLink(): Link {
  const host = createHost({
    app: "web",
    call: desktopCall,
    browser: true,
    complete: streamCompletion,
    webTool: runWebTool,
    describe: describeAttachments,
    settings: codeSettings,
    skillsOff,
    rules: { read: readRules, write: writeRules },
    store: {
      loadAll: loadSaved,
      put: async (s) => void (await tx("readwrite", (st) => st.put(s))),
      delete: async (id) => void (await tx("readwrite", (st) => st.delete(id))),
    },
  });
  // Only while it is the link: when this page works in a paired computer, its view comes from there.
  const watch = attentionWatcher();
  host.subscribe((ev) => {
    if (link !== host) return;
    setView(applyEvent(view, ev));
    // A session that needs an answer or finished, while the user looks elsewhere (docs/product/code.md#attention).
    const a = ev.type === "run.changed" ? watch(ev.id, ev.run, view.sessions[ev.id]?.title ?? "") : null;
    if (a) announceInPage(a, codeSettings().attention);
  });
  return host;
}

const loadSaved = async () => ((await tx("readonly", (s) => s.getAll()).catch(() => [])) as CodeSession[] | undefined) ?? [];
const IMPORTED = "neuralgtr.code.imported";

/**
 * The host in the desktop app's background process (docs/product/agent-host.md): commands and events go through the main process. Settings, turned-off skills, saved
 * rules and This-device connections live in this window, so they are sent over whenever they change.
 */
function backgroundLink(): Link {
  // Events that come before the snapshot are kept and applied on top of it.
  let early: HostEvent[] | null = [];
  let loading: Promise<void> | null = null;
  let asked = 0;
  /** A fresh snapshot, whatever was loaded or is on its way. */
  const resume = () => {
    early = [];
    loading = null;
    setView(emptyView());
    return load();
  };
  // Only while it is the link: when this page works in another computer, its view comes from there.
  onDesktopEvent("agent:event", (data) => {
    if (link !== self) return;
    const ev = data as HostEvent;
    if (early) early.push(ev);
    else setView(applyEvent(view, ev));
  });
  // The background process restarted (it crashed): its turns ended; take a fresh snapshot.
  onDesktopEvent("agent:reset", () => {
    if (link === self) void resume();
  });
  // A rule the agent saved ("Always") is stored here, with the others.
  onDesktopEvent("agent:rules", (data) => {
    const r = data as { projectId: string; rules: string[] };
    writeRules(r.projectId, r.rules);
  });

  const pushConfig = async () => {
    const projects = await desktopCall<CodeProject[]>("code:projects").catch(() => []);
    const rules = Object.fromEntries(projects.map((p) => [p.id, readRules(p.id)]));
    await desktopCall("agent:config", { settings: codeSettings(), skillsOff: [...skillsOff()], rules }).catch(() => undefined);
  };
  // Once it's known where the keys live, so an empty list read while loading never replaces the kept one.
  const pushProviders = async () => {
    await deviceKeysReady();
    const h = providerHeaders();
    return desktopCall("agent:providers", { value: h[PROVIDERS_HEADER] ?? null, search: h[SEARCH_HEADER] ?? null }).catch(() => undefined);
  };
  onCodeSettings(() => void pushConfig());
  onSkillsOff(() => void pushConfig());
  onRules(() => void pushConfig());
  onDeviceConnections(() => void pushProviders());
  onDeviceSearchBackend(() => void pushProviders());

  const load = () =>
    (loading ??= (async () => {
      const mine = ++asked;
      await Promise.all([pushConfig(), pushProviders()]);
      // Sessions this window kept before the background host: copied over once (they stay in IndexedDB too).
      let imported = false;
      try {
        imported = localStorage.getItem(IMPORTED) === "1";
      } catch {
        // storage blocked: try the copy (it skips sessions the host has)
      }
      if (!imported) {
        const saved = await loadSaved();
        if (saved.length) await desktopCall("agent:command", { type: "sessions.import", sessions: saved });
        try {
          localStorage.setItem(IMPORTED, "1");
        } catch {
          // asked again next time; harmless
        }
      }
      const snap = await desktopCall<HostView>("agent:snapshot");
      // Another computer's Code is shown now, or a newer snapshot is on its way.
      if (link !== self || asked !== mine) return;
      const pending = early ?? [];
      early = null;
      setView(pending.reduce(applyEvent, { ...snap, loaded: true }));
    })());

  const self: Link = {
    handle: (cmd) => {
      // A new session shows at once; the host's session.put replaces it moments later.
      if (cmd.type === "session.create") setView({ ...view, sessions: { ...view.sessions, [cmd.session.id]: cmd.session } });
      return desktopCall("agent:command", cmd);
    },
    load,
    resume,
  };
  return self;
}

// In the desktop app turns always run in its background process, so they outlive the window. The page host is for the
// web app opened in a browser, where Code's tools aren't available anyway.
let link: Link = desktopBridge() ? backgroundLink() : pageLink();

/**
 * Works in a paired computer's Code from this browser (docs/product/remote.md): commands go to that computer's agent
 * host and the view follows its events. Returns a function that goes back to this page's own host.
 */
export function attachRemoteHost(client: Pick<AgentClient, "command" | "view" | "onChange">): () => void {
  const own = link;
  const show = () => setView({ ...client.view(), loaded: true });
  const remote: Link = { handle: (cmd) => client.command(cmd), load: async () => show() };
  link = remote;
  show();
  const off = client.onChange(show);
  return () => {
    off();
    if (link !== remote) return;
    link = own;
    setView(emptyView());
    void (own.resume ?? own.load)();
  };
}

export const loadSessions = (): Promise<void> => link.load();

/** The view now, and a listener for every change to it (outside React: lib/agent/session-sync.ts). */
export const codeView = (): HostView => view;
export function onCodeView(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useCodeState(): HostView {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => view,
    () => view,
  );
}

/** A new session; it is in the view as soon as this returns (the host takes it before any await). */
/** A new session; `worktree`: it works in its own git worktree (docs/product/code.md#worktrees). */
export function createSession(projectId: string, mode: Mode = codeSettings().defaultMode, worktree?: CodeProject): CodeSession {
  const s: CodeSession = {
    ...(worktree ? { workProjectId: worktree.id, branch: worktree.branch } : {}),
    computer: codeSettings().computer,
    id: newId(),
    projectId,
    title: "New session",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    items: [],
    todos: [],
    mode,
  };
  void link.handle({ type: "session.create", session: s });
  track("code_session_started");
  return s;
}

/** Adds a session made elsewhere (an imported file, lib/agent/session-export.ts); it is in the view at once. */
export const addSession = (s: CodeSession) => void link.handle({ type: "session.create", session: s });

export const deleteSession = (id: string) => void link.handle({ type: "session.delete", id });
/** Renames a session (the Inspector's title field). */
export const renameSession = (id: string, title: string) => void link.handle({ type: "session.set", id, set: { title } });
/** Remembers the model picked in a session. */
export const setSessionModel = (id: string, model: string) => void link.handle({ type: "session.set", id, set: { model } });
/** The custom agent a session runs as and its model variant ("" for the default; docs/product/code.md#custom-agents). */
export const setSessionAgent = (id: string, set: { agent?: string; variant?: string }) => void link.handle({ type: "session.set", id, set });
/** Turns computer access on or off for a session; it applies from the next step. */
export const setComputerAccess = (id: string, on: boolean) => void link.handle({ type: "session.set", id, set: { computer: on } });
/** Makes a new session one whose tools run on its cloud computer (docs/product/cloud-coding.md#sessions-on-the-cloud-computer). */
export const setSessionCloud = (id: string, cloud: { repo: string; commit: string }) => void link.handle({ type: "session.cloud", id, cloud });
/** Keeps a session to this computer, or not (docs/product/code.md#sessions-kept-to-this-computer). */
export const setSessionLocal = (id: string, local: boolean) => void link.handle({ type: "session.set", id, set: { local } });
/** Switching to plan mode remembers the mode to go back to when the plan is approved. */
export const setMode = (id: string, mode: Mode) => void link.handle({ type: "session.set", id, set: { mode } });
/** Clears the sidebar's unread dot, or moves a session in or out of the archive (docs/product/code.md#finding-past-work). */
export const setSessionFlags = (id: string, set: { unread?: boolean; archived?: boolean }) => void link.handle({ type: "session.set", id, set });

// ---- running ----

export const isRunning = (id: string) => !!view.running[id];
export const stop = (id: string) => void link.handle({ type: "session.stop", id });
/** Stops one subagent and what it started (docs/product/code.md#subagents-of-subagents); the turn goes on. */
export const stopSubagent = (id: string, toolId: string) => link.handle({ type: "session.stop-subagent", id, toolId });
/** Runs a tool an MCP app asked for (docs/product/code.md#mcp-apps), after the session's rules and the user's OK. */
export const callForApp = (id: string, toolId: string, tool: string, args: Record<string, unknown>) => link.handle({ type: "session.mcp-app-call", id, toolId, tool, args });

/**
 * A message sent while the agent works: added to the running turn before its next step (loop.ts `inbox`). Messages
 * the turn ends without taking are sent as the next message. False when nothing is running (send it instead).
 */
/** `queue`: sent when the turn ends instead of before its next step (docs/product/code.md#steering). */
export const steer = (id: string, text: string, queue = false) => link.handle({ type: "session.steer", id, text, ...(queue ? { queue } : {}) });

/** Messages waiting to be added to the running turn, for the view. */
export const queuedMessages = (id: string): readonly AgentItem[] => view.running[id]?.queue ?? NO_QUEUE;
const NO_QUEUE: readonly AgentItem[] = [];

/** The user's answer to the question they saw (`RunView.pending`). */
export const answer = (id: string, ask: string | undefined, approval: Approval) => void link.handle({ type: "session.answer", id, ask, approval, whole: true });

/**
 * Sends a message and runs the agent until it finishes, stops or proposes a plan. `command`: the slash
 * command the user typed, shown in the transcript in place of the prompt it became.
 */
export const send = (id: string, text: string, ctx: RunContext, attachments: Attachment[] = [], command?: string, run?: CommandRun) =>
  link.handle({ type: "session.send", id, text, ctx, attachments, command, ...(run ? { run } : {}) });

/** Starts goal mode (docs/product/code.md#goal-mode): the agent works toward `objective` across turns until it's met. */
export const sendGoal = (id: string, objective: string, ctx: RunContext, attachments: Attachment[] = []) =>
  link.handle({ type: "session.send", id, text: objective, ctx, attachments, goal: true });

/** Approves the proposed plan: back to the working mode, and the agent carries it out. */
export const approvePlan = (id: string, ctx: RunContext) => link.handle({ type: "session.approve-plan", id, ctx });

/**
 * Rewinds a session to before a message (`itemId`: its checkpoint or the message): by default the folder goes back to
 * the checkpoint and the conversation from there on is removed; `restore` picks only one of the two
 * (docs/product/code.md#rewind). Returns that message's text for the composer ("" for files only).
 */
export const rewind = (id: string, itemId: string, project: CodeProject, restore?: RewindRestore) =>
  link.handle({ type: "session.rewind", id, itemId, project, ...(restore ? { restore } : {}) });

/**
 * Puts back what the last rewind took: the messages, and the folder as it was before it (docs/product/code.md#rewind).
 * Offered while the session's `redo` is set. False when the files couldn't come back too.
 */
export const redo = (id: string, project: CodeProject) => link.handle({ type: "session.redo", id, project });

/**
 * Hands a secret typed for a waiting request_secret call to the process that runs commands
 * (docs/product/code.md#secrets), past the agent host and the session. Answer the call with "once" after it.
 */
export const offerSecret = async (project: string, session: string, call: { callId: string; args: Record<string, unknown> }, value: string): Promise<void> => {
  await codeCall("code:secret-offer", { project, session, callId: call.callId, name: call.args.name, value });
};

/** Folds the session's earlier work into a checkpoint now (`/compact`). False when there is nothing to fold yet. */
export const compact = (id: string, ctx: RunContext) => link.handle({ type: "session.compact", id, ctx });

// ---- automations (docs/product/code.md#automations) ----

/** Adds or changes an automation; throws the host's plain message when something is wrong with it. */
export const saveAutomation = (a: AutomationInput) => link.handle({ type: "automation.save", automation: a });
export const deleteAutomation = (id: string) => link.handle({ type: "automation.delete", id });
/** Runs one now: the new session's id, or null when it was skipped (its last run says why). */
export const runAutomation = (id: string) => link.handle({ type: "automation.run", id });
/** The linked projects' context for automations and `ngtr`, which run without the window (docs/product/web.md#projects). */
export const setWorkspaces = (workspaces: Record<string, WorkspaceContext>) => link.handle({ type: "workspaces.set", workspaces });

/** The first checkpoint of a session: what "Review changes" compares against. */
export const firstCheckpoint = (s: CodeSession) => s.items.find((it): it is Extract<AgentItem, { kind: "checkpoint" }> => it.kind === "checkpoint") ?? null;

/** The project's and user's agent files (agents.ts reads them; docs/product/code.md#custom-agents). */
export async function loadAgentFiles(projectId: string): Promise<AgentFile[]> {
  return codeCall<AgentFile[]>("code:agents", { project: projectId }).catch(() => []);
}

/** The project's and user's skills and custom slash commands, read fresh (docs/product/code.md#skills-and-slash-commands). */
export async function loadCustom(projectId: string): Promise<CustomList> {
  return codeCall<CustomList>("code:custom", { project: projectId }).catch(() => ({ skills: [], commands: [] }));
}

/** A skill's instructions, for running it with /name: a built-in from the app, any other from the desktop app. */
export async function skillInstructions(projectId: string, name: string, custom: CustomList | null): Promise<string> {
  const built = builtInSkill(name, custom);
  if (built) return built.body;
  const r = await codeCall<ToolRunResult>("code:tool", { project: projectId, name: "skill", args: { name } });
  return r.output;
}

export type SkillScope = "project" | "user";
export interface SkillDraft {
  scope: SkillScope;
  name: string;
  description: string;
  body: string;
  previous?: string;
}
export const getSkill = (projectId: string | undefined, name: string) =>
  codeCall<{ name: string; description: string; source: SkillScope; body: string; files: string[] }>("code:skill-get", { project: projectId, name });
export const saveSkill = (projectId: string | undefined, d: SkillDraft) => desktopCall<{ name: string }>("code:skill-save", { project: projectId, ...d });
export const deleteSkill = (projectId: string | undefined, name: string, scope: SkillScope) => desktopCall<void>("code:skill-delete", { project: projectId, name, scope });
/** Opens the native dialog; null when cancelled. */
export const importSkill = (projectId: string | undefined, scope: SkillScope, kind: "zip" | "folder") =>
  desktopCall<{ name: string } | null>("code:skill-import", { project: projectId, scope, kind });
/** Opens the native save dialog; the saved path, or null when cancelled. */
export const exportSkill = (projectId: string | undefined, name: string) => desktopCall<string | null>("code:skill-export", { project: projectId, name });

/** A custom slash command's prompt. */
export const commandPrompt = (projectId: string, name: string) => codeCall<string>("code:command", { project: projectId, name });

/**
 * A custom command run with what the user typed after it (docs/product/code.md#custom-commands): the desktop app
 * fills `$1`, `$2`, `$ARGUMENTS`, runs its `` !`command` `` blocks and reads its front matter.
 */
export const runCommandFile = (projectId: string, name: string, args: string) =>
  codeCall<{ prompt: string } & CommandRun>("code:command-run", { project: projectId, name, args });

/** A hook (docs/product/code.md#hooks), as in hooks.json. */
export interface CodeHook {
  event: "before_tool" | "after_tool" | "turn_end";
  tools?: string[];
  command: string;
  timeout?: number;
}
export interface HookList {
  user: CodeHook[];
  userError: string | null;
  project: { hooks: CodeHook[]; error: string | null; trusted: boolean } | null;
  /** The user approved the project's hooks, and the file is another one now, or gone: automations wait for them. */
  changed?: boolean;
}
/** Your hooks, and a project's when one is given. */
export const loadHooks = (projectId?: string) => desktopCall<HookList>("code:hooks", { project: projectId });
/** Saves your hooks to ~/.neuralgtr/hooks.json; throws the first problem (checked in the desktop app). */
export const saveUserHooks = (hooks: CodeHook[]) => desktopCall<CodeHook[]>("code:hooks-save-user", { hooks });
/** Forgets the approval of a project's hooks: they're asked about again before they next run. */
export const untrustHooks = (projectId: string) => desktopCall<boolean>("code:hooks-untrust", { project: projectId });

/** An MCP server as the page sees it (docs/product/code.md#mcp-servers): names of env and header values, never the values. */
export interface McpServerView {
  name: string;
  type: "stdio" | "http";
  command?: string;
  args?: string[];
  url?: string;
  envKeys: string[];
  headerKeys: string[];
  /** A remote server: the app holds an OAuth sign-in for it / it last asked for one (docs/product/code.md#signing-in-to-mcp-servers). */
  signedIn?: boolean;
  needsSignIn?: boolean;
  /** One of your remote servers: where it's kept (docs/product/connectors.md#where-a-connector-is-kept). */
  place?: ConnectorPlace;
}
export interface McpServerList {
  user: McpServerView[];
  userError: string | null;
  project: { servers: McpServerView[]; error: string | null; trusted: boolean } | null;
}
/** A server to save: env and header values as typed, or null to keep the stored one. */
export type McpServerInput =
  | { name: string; type: "stdio"; command: string; args: string[]; env: Record<string, string | null> }
  | { name: string; type: "http"; url: string; headers: Record<string, string | null> };

export const loadMcpServers = (projectId?: string) => desktopCall<McpServerList>("code:mcp-servers", { project: projectId });
/** Saves your servers (encrypted values stay in the desktop app); throws the first problem. */
export const saveMcpServers = (servers: McpServerInput[]) => desktopCall<McpServerView[]>("code:mcp-save-user", { servers });
/** Forgets the approval of a project's MCP files and stops its servers. */
export const untrustMcp = (projectId: string) => desktopCall<boolean>("code:mcp-untrust", { project: projectId });
/** Signs in to a remote server in the browser (or signs out), by name; the desktop app reads its address itself. */
export const signInMcp = (name: string, projectId?: string, signOut = false) => desktopCall<boolean>("code:mcp-sign-in", { name, project: projectId, signOut });
/** Where one of your remote servers is kept: this computer, the account, or the account with its sign-in. */
export const placeMcp = (name: string, place: ConnectorPlace) => desktopCall<McpServerView[]>("code:mcp-place", { name, place });
/** Stops the servers (one project's, or all); they start again on the next message. */
export const restartMcp = (projectId?: string) => desktopCall<boolean>("code:mcp-restart", { project: projectId });
