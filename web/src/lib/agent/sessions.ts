"use client";

/**
 * NeuralGTR Code's sessions (docs/product/desktop.md#the-coding-agent): many at once, each tied to a project
 * folder, running in the background while you look at another one. The page is a client of the agent host
 * (lib/agent/host.ts, docs/product/agent-host.md): it sends protocol commands and keeps its view by folding the
 * host's events into it. Sessions are kept in this app's IndexedDB (they stay on this computer). A checkpoint of
 * the folder is taken before every message, so any turn can be rewound.
 */

import type { Attachment } from "@/types/chat";
import { useSyncExternalStore } from "react";

import { streamCompletion } from "@/lib/chat/api-client";
import { describeAttachments } from "@/lib/chat/image-describe";
import { desktopCall, type CodeProject, type ToolRunResult } from "@/lib/desktop/desktop-bridge";
import { runWebTool } from "@/lib/tools/web-tools";

import { builtInSkill, type CustomList } from "./commands";
import { codeSettings } from "./code-settings";
import { skillsOff } from "./skill-settings";
import { createHost } from "./host";
import { newId, type AgentItem } from "./loop";
import { readRules, writeRules } from "./project-rules";
import { applyEvent, emptyView, type Approval, type CodeSession, type HostView, type RunContext } from "./protocol";
import type { Mode } from "./tools";

export type { Approval, CodeSession, RunContext } from "./protocol";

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

const host = createHost({
  call: desktopCall,
  complete: streamCompletion,
  webTool: runWebTool,
  describe: describeAttachments,
  settings: codeSettings,
  skillsOff,
  rules: { read: readRules, write: writeRules },
  store: {
    loadAll: async () => ((await tx("readonly", (s) => s.getAll())) as CodeSession[] | undefined) ?? [],
    put: async (s) => void (await tx("readwrite", (st) => st.put(s))),
    delete: async (id) => void (await tx("readwrite", (st) => st.delete(id))),
  },
});

let view: HostView = emptyView();
const listeners = new Set<() => void>();
host.subscribe((ev) => {
  const next = applyEvent(view, ev);
  if (next === view) return;
  view = next;
  listeners.forEach((fn) => fn());
});

export const loadSessions = (): Promise<void> => host.load();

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
export function createSession(projectId: string, mode: Mode = codeSettings().defaultMode): CodeSession {
  const s: CodeSession = {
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
  void host.handle({ type: "session.create", session: s });
  return s;
}

export const deleteSession = (id: string) => void host.handle({ type: "session.delete", id });
/** Renames a session (the Inspector's title field). */
export const renameSession = (id: string, title: string) => void host.handle({ type: "session.set", id, set: { title } });
/** Remembers the model picked in a session. */
export const setSessionModel = (id: string, model: string) => void host.handle({ type: "session.set", id, set: { model } });
/** Turns computer access on or off for a session; it applies from the next step. */
export const setComputerAccess = (id: string, on: boolean) => void host.handle({ type: "session.set", id, set: { computer: on } });
/** Switching to plan mode remembers the mode to go back to when the plan is approved. */
export const setMode = (id: string, mode: Mode) => void host.handle({ type: "session.set", id, set: { mode } });

// ---- running ----

export const isRunning = (id: string) => !!view.running[id];
export const stop = (id: string) => void host.handle({ type: "session.stop", id });

/**
 * A message sent while the agent works: added to the running turn before its next step (loop.ts `inbox`). Messages
 * the turn ends without taking are sent as the next message. False when nothing is running (send it instead).
 */
export const steer = (id: string, text: string) => host.handle({ type: "session.steer", id, text });

/** Messages waiting to be added to the running turn, for the view. */
export const queuedMessages = (id: string): readonly AgentItem[] => view.running[id]?.queue ?? NO_QUEUE;
const NO_QUEUE: readonly AgentItem[] = [];

/** The user's answer to the tool call waiting for approval. */
export const answer = (id: string, approval: Approval) => void host.handle({ type: "session.answer", id, approval });

/**
 * Sends a message and runs the agent until it finishes, stops or proposes a plan. `command`: the slash
 * command the user typed, shown in the transcript in place of the prompt it became.
 */
export const send = (id: string, text: string, ctx: RunContext, attachments: Attachment[] = [], command?: string) =>
  host.handle({ type: "session.send", id, text, ctx, attachments, command });

/** Approves the proposed plan: back to the working mode, and the agent carries it out. */
export const approvePlan = (id: string, ctx: RunContext) => host.handle({ type: "session.approve-plan", id, ctx });

/**
 * Rewinds a session to before the message after checkpoint `itemId`: the folder goes back to that
 * checkpoint and the conversation from there on is removed. Returns that message's text (for the composer).
 */
export const rewind = (id: string, itemId: string, project: CodeProject) => host.handle({ type: "session.rewind", id, itemId, project });

/** The first checkpoint of a session: what "Review changes" compares against. */
export const firstCheckpoint = (s: CodeSession) => s.items.find((it): it is Extract<AgentItem, { kind: "checkpoint" }> => it.kind === "checkpoint") ?? null;

/** The project's and user's skills and custom slash commands, read fresh (docs/product/desktop.md#skills-and-slash-commands). */
export async function loadCustom(projectId: string): Promise<CustomList> {
  return desktopCall<CustomList>("code:custom", { project: projectId }).catch(() => ({ skills: [], commands: [] }));
}

/** A skill's instructions, for running it with /name: a built-in from the app, any other from the desktop app. */
export async function skillInstructions(projectId: string, name: string, custom: CustomList | null): Promise<string> {
  const built = builtInSkill(name, custom);
  if (built) return built.body;
  const r = await desktopCall<ToolRunResult>("code:tool", { project: projectId, name: "skill", args: { name } });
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
  desktopCall<{ name: string; description: string; source: SkillScope; body: string; files: string[] }>("code:skill-get", { project: projectId, name });
export const saveSkill = (projectId: string | undefined, d: SkillDraft) => desktopCall<{ name: string }>("code:skill-save", { project: projectId, ...d });
export const deleteSkill = (projectId: string | undefined, name: string, scope: SkillScope) => desktopCall<void>("code:skill-delete", { project: projectId, name, scope });
/** Opens the native dialog; null when cancelled. */
export const importSkill = (projectId: string | undefined, scope: SkillScope, kind: "zip" | "folder") =>
  desktopCall<{ name: string } | null>("code:skill-import", { project: projectId, scope, kind });
/** Opens the native save dialog; the saved path, or null when cancelled. */
export const exportSkill = (projectId: string | undefined, name: string) => desktopCall<string | null>("code:skill-export", { project: projectId, name });

/** A custom slash command's prompt. */
export const commandPrompt = (projectId: string, name: string) => desktopCall<string>("code:command", { project: projectId, name });

/** A hook (docs/product/desktop.md#hooks), as in hooks.json. */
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
}
/** Your hooks, and a project's when one is given. */
export const loadHooks = (projectId?: string) => desktopCall<HookList>("code:hooks", { project: projectId });
/** Saves your hooks to ~/.neuralgtr/hooks.json; throws the first problem (checked in the desktop app). */
export const saveUserHooks = (hooks: CodeHook[]) => desktopCall<CodeHook[]>("code:hooks-save-user", { hooks });
/** Forgets the approval of a project's hooks: they're asked about again before they next run. */
export const untrustHooks = (projectId: string) => desktopCall<boolean>("code:hooks-untrust", { project: projectId });

/** An MCP server as the page sees it (docs/product/desktop.md#mcp-servers): names of env and header values, never the values. */
export interface McpServerView {
  name: string;
  type: "stdio" | "http";
  command?: string;
  args?: string[];
  url?: string;
  envKeys: string[];
  headerKeys: string[];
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
/** Stops the servers (one project's, or all); they start again on the next message. */
export const restartMcp = (projectId?: string) => desktopCall<boolean>("code:mcp-restart", { project: projectId });
