"use client";

/**
 * NeuralGTR Code's sessions (docs/product/desktop.md#the-coding-agent): many at once, each tied to a project
 * folder, running in the background while you look at another one. Kept in this app's IndexedDB (they stay
 * on this computer); the running state (stop, a pending approval) lives here in memory. A checkpoint of the
 * folder is taken before every message, so any turn can be rewound.
 */

import type { Attachment } from "@/types/chat";
import { useSyncExternalStore } from "react";

import { streamCompletion, type ModelInfo } from "@/lib/chat/api-client";
import { identityBlock } from "@/lib/models/identity";
import { describeAttachments } from "@/lib/chat/image-describe";
import { desktopCall, type CodeProject, type ToolRunResult } from "@/lib/desktop/desktop-bridge";

import { allSkills, builtInSkill, type CustomList } from "./commands";
import { codeSettings } from "./code-settings";
import { skillsOff } from "./skill-settings";
import { shownInstructions, touchedPaths, withInstructions } from "./instructions";
import { newId, runAgent, type AgentItem, type Todo } from "./loop";
import { agentSystemPrompt, subagentSystemPrompt } from "./prompt";
import { readRules, writeRules } from "./project-rules";
import { commandRule, denyReason, isMcpTool, needsApproval, type McpToolInfo, type Mode } from "./tools";
import { isComputerTool } from "@/lib/desktop/computer";
import { isWebTool, runWebTool } from "@/lib/tools/web-tools";

export interface CodeSession {
  id: string;
  projectId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  items: AgentItem[];
  todos: Todo[];
  mode: Mode;
  /** The mode to go back to after a plan is approved. */
  workMode?: Mode;
  /** The model the session last ran with; opening the session picks it again. */
  model?: string;
  /**
   * The project the session's tools work in, when it isn't `projectId`: its own git worktree
   * (docs/product/desktop.md#worktrees). The session is still listed under `projectId`.
   */
  workProjectId?: string;
  /** The worktree's branch, shown in the session's header. */
  branch?: string;
  /** Computer access: terminal commands and files outside the project, each asked about in the app (docs/product/desktop.md#computer-access). */
  computer?: boolean;
}

export type Approval = "once" | "always" | "deny";

interface RunState {
  abort: AbortController;
  pending: { toolId: string; resolve: (a: Approval) => void } | null;
  /** Messages sent while the turn runs, not yet taken by the loop (docs/product/desktop.md#steering). */
  queue: AgentItem[];
}

interface State {
  loaded: boolean;
  sessions: Record<string, CodeSession>;
  running: Record<string, RunState>;
}

let state: State = { loaded: false, sessions: {}, running: {} };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());
const setState = (next: State) => {
  state = next;
  emit();
};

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

const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
function persist(id: string): void {
  clearTimeout(saveTimers.get(id));
  saveTimers.set(
    id,
    setTimeout(() => {
      saveTimers.delete(id);
      const s = state.sessions[id];
      // Streaming flags aren't saved: a reloaded session isn't running.
      if (s)
        void tx("readwrite", (st) => st.put({ ...s, items: s.items.map((it) => (it.kind === "assistant" ? { ...it, streaming: false } : it)) })).catch(
          () => undefined,
        );
    }, 600),
  );
}

/** A tool that was waiting or running (also inside a subagent) when the app closed didn't finish. */
function unfinishedStopped(items: AgentItem[]): AgentItem[] {
  return items.map((it) =>
    it.kind !== "tool"
      ? it
      : {
          ...it,
          ...(it.status === "waiting" || it.status === "running" ? { status: "stopped" as const } : {}),
          ...(it.sub ? { sub: unfinishedStopped(it.sub) } : {}),
        },
  );
}

let loading: Promise<void> | null = null;
export function loadSessions(): Promise<void> {
  loading ??= (async () => {
    const all = ((await tx("readonly", (s) => s.getAll()).catch(() => [])) as CodeSession[]) ?? [];
    const sessions: Record<string, CodeSession> = { ...state.sessions };
    for (const s of all) {
      s.items = unfinishedStopped(s.items);
      sessions[s.id] ??= s;
    }
    setState({ ...state, loaded: true, sessions });
  })();
  return loading;
}

export function useCodeState(): State {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => state,
    () => state,
  );
}

function put(s: CodeSession): void {
  setState({ ...state, sessions: { ...state.sessions, [s.id]: { ...s, updatedAt: Date.now() } } });
  persist(s.id);
}

const patch = (id: string, change: Partial<CodeSession>) => {
  const s = state.sessions[id];
  if (s) put({ ...s, ...change });
};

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
  put(s);
  return s;
}

export function deleteSession(id: string): void {
  stop(id);
  const { [id]: _gone, ...rest } = state.sessions;
  void _gone;
  setState({ ...state, sessions: rest });
  void tx("readwrite", (s) => s.delete(id)).catch(() => undefined);
}

/** Switching to plan mode remembers the mode to go back to when the plan is approved. */
/** Renames a session (the Inspector's title field). */
export function renameSession(id: string, title: string): void {
  const t = title.replace(/\s+/g, " ").trim().slice(0, 80);
  if (t && state.sessions[id]) patch(id, { title: t });
}

/** Remembers the model picked in a session. */
export function setSessionModel(id: string, model: string): void {
  if (state.sessions[id] && state.sessions[id].model !== model) patch(id, { model });
}

/** Turns computer access on or off for a session; it applies from the next step. */
export function setComputerAccess(id: string, on: boolean): void {
  if (state.sessions[id]) patch(id, { computer: on });
}

export function setMode(id: string, mode: Mode): void {
  const s = state.sessions[id];
  if (!s) return;
  patch(id, mode === "plan" && s.mode !== "plan" ? { mode, workMode: s.mode } : { mode });
}

// ---- running ----

export interface RunContext {
  project: CodeProject;
  model: string;
  /** The model's listing (name, provider), for the prompt's identity lines (lib/models/identity.ts). */
  modelInfo?: ModelInfo;
  /** Describes attached images when the model can't see them (lib/chat/image-describe.ts). */
  describer?: ModelInfo | null;
  contextTokens: number;
  sandbox: boolean;
  platform: string;
  extra?: Record<string, unknown>;
}

export const isRunning = (id: string) => !!state.running[id];

function setRun(id: string, run: RunState | null): void {
  const running = { ...state.running };
  if (run) running[id] = run;
  else delete running[id];
  setState({ ...state, running });
}

export function stop(id: string): void {
  const r = state.running[id];
  if (!r) return;
  r.abort.abort();
  r.pending?.resolve("deny");
  // A command that is running ends too (its whole process group).
  for (const it of state.sessions[id]?.items ?? []) {
    if (it.kind !== "tool") continue;
    if (it.status === "running") void desktopCall("code:abort", { callId: it.callId }).catch(() => undefined);
    // A subagent's commands run under ids of their own (loop.ts runSubagent).
    for (const sub of it.sub ?? [])
      if (sub.kind === "tool" && sub.status === "running") void desktopCall("code:abort", { callId: `${it.callId}/${sub.callId}` }).catch(() => undefined);
  }
}

/**
 * A message sent while the agent works: added to the running turn before its next step (loop.ts `inbox`). Messages
 * the turn ends without taking are sent as the next message. False when nothing is running (send it instead).
 */
export function steer(id: string, text: string): boolean {
  const r = state.running[id];
  if (!r || r.abort.signal.aborted || !text.trim()) return false;
  setRun(id, { ...r, queue: [...r.queue, { kind: "user", id: newId(), text, at: Date.now(), steer: true }] });
  return true;
}

/** Messages waiting to be added to the running turn, for the view. */
export const queuedMessages = (id: string): readonly AgentItem[] => state.running[id]?.queue ?? NO_QUEUE;
const NO_QUEUE: readonly AgentItem[] = [];

/** The user's answer to the tool call waiting for approval. */
export function answer(id: string, a: Approval): void {
  const r = state.running[id];
  if (!r?.pending) return;
  const p = r.pending;
  setRun(id, { ...r, pending: null });
  p.resolve(a);
}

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

/**
 * Sends a message and runs the agent until it finishes, stops or proposes a plan. `command`: the slash
 * command the user typed, shown in the transcript in place of the prompt it became.
 */
/** How many times turn_end hooks may send the agent back to work for one message. */
const TURN_END_ROUNDS = 3;

export async function send(id: string, text: string, ctx: RunContext, attachments: Attachment[] = [], command?: string): Promise<void> {
  const s0 = state.sessions[id];
  if (!s0 || state.running[id] || (!text.trim() && !attachments.length)) return;
  const abort = new AbortController();
  setRun(id, { abort, pending: null, queue: [] });
  let left: AgentItem[] = [];
  try {
    const items: AgentItem[] = [...s0.items];
    const prefs = codeSettings();
    // A checkpoint of the folder before this message (rewind goes back to it), unless turned off in Settings → Code.
    if (prefs.checkpoints)
      try {
        const snapshot = await desktopCall<string>("code:checkpoint", { project: ctx.project.id, label: (command ?? text).slice(0, 80) });
        items.push({ kind: "checkpoint", id: newId(), snapshot, at: Date.now(), label: (command ?? text).slice(0, 80) });
      } catch (e) {
        items.push({
          kind: "error",
          id: newId(),
          text: `No checkpoint for this turn (${e instanceof Error ? e.message : String(e)}). Rewind won't be available for it.`,
        });
      }
    // Images for a model that can't see: described once by one of our vision models (lib/chat/image-describe.ts).
    if (ctx.describer && attachments.some((a) => a.kind === "image")) {
      try {
        attachments = await describeAttachments(attachments, ctx.describer, AbortSignal.timeout(180_000));
      } catch (e) {
        items.push({ kind: "error", id: newId(), text: e instanceof Error ? e.message : String(e) });
      }
    }
    items.push({ kind: "user", id: newId(), text, at: Date.now(), ...(attachments.length ? { attachments } : {}), ...(command ? { command } : {}) });
    const title = s0.title === "New session" ? ((command ?? text).trim() || attachments.map((a) => a.name).join(", ")).replace(/\s+/g, " ").trim().slice(0, 60) : s0.title;
    patch(id, { items, title, model: ctx.model });

    // Read fresh every turn, so edits to AGENTS.md and new skills apply right away.
    const [instructions, custom] = await Promise.all([
      desktopCall<string | null>("code:instructions", { project: ctx.project.id }).catch(() => null),
      loadCustom(ctx.project.id),
    ]);
    const off = skillsOff();
    const skills = allSkills(custom, off);
    // Subfolder AGENTS.md files already shown in this session; each is added to a tool result once.
    const shown = shownInstructions(items);
    const mode = () => state.sessions[id]?.mode ?? "ask";
    // MCP servers (docs/product/desktop.md#mcp-servers): started or reused by the desktop app; one that fails is
    // reported once (until its error changes), the others still work.
    const mcp = prefs.mcp ? await loadMcpTools(ctx.project.id) : { tools: [], servers: [], errors: [] };
    const freshErrors = mcp.errors.filter((e) => mcpErrorsShown.get(`${ctx.project.id}:${e.name}`) !== e.error);
    for (const e of mcp.errors) mcpErrorsShown.set(`${ctx.project.id}:${e.name}`, e.error);
    if (freshErrors.length) {
      items.push(...freshErrors.map((e): AgentItem => ({ kind: "error", id: newId(), text: `MCP server ${e.name} isn't available: ${e.error}` })));
      patch(id, { items });
    }
    const options: Parameters<typeof runAgent>[0] = {
      items,
      system: agentSystemPrompt({
        identity: identityBlock(ctx.modelInfo ?? ctx.model, "code"),
        projectName: ctx.project.name,
        root: ctx.project.root,
        platform: ctx.platform,
        sandbox: ctx.sandbox,
        network: ctx.project.network,
        mode: mode(),
        instructions,
        computer: state.sessions[id]?.computer !== false,
        skills,
        userInstructions: prefs.instructions,
        subagents: prefs.subagents,
        mcpServers: mcp.servers,
      }),
      subagent: prefs.subagents
        ? {
            system: subagentSystemPrompt({ projectName: ctx.project.name, root: ctx.project.root, platform: ctx.platform, instructions }),
            maxSteps: prefs.subagentSteps,
          }
        : undefined,
      maxSteps: prefs.maxSteps,
      web: prefs.web,
      mcp: mcp.tools,
      model: ctx.model,
      vision: ctx.modelInfo?.vision,
      mode,
      computer: () => state.sessions[id]?.computer !== false,
      skills: skills.length > 0,
      contextTokens: ctx.contextTokens,
      extra: ctx.extra,
      // Long sessions fold their work into a checkpoint near the window (lib/agent/compaction.ts).
      compact: true,
      needsApproval: (name, args) => needsApproval(name, args, mode(), { sandbox: ctx.sandbox, rules: readRules(ctx.project.id, "allow"), mcp: mcp.tools }),
      // Deny rules always win: such a command never runs, whatever the mode or an allow rule says.
      blocked: (name, args) => denyReason(name, args, readRules(ctx.project.id, "deny")),
      inbox: () => {
        const r = state.running[id];
        if (!r?.queue.length) return [];
        setRun(id, { ...r, queue: [] });
        return r.queue;
      },
      // Background commands that ended, so the agent is told instead of polling read_background.
      notices: () => desktopCall<string[]>("code:background-ended", { project: ctx.project.id }),
      approve: (tool) =>
        new Promise<Approval>((resolve) => {
          const r = state.running[id];
          if (!r || abort.signal.aborted) return resolve("deny");
          setRun(id, {
            ...r,
            pending: {
              toolId: tool.id,
              resolve: (a) => {
                if (a === "always") {
                  const allowed = readRules(ctx.project.id, "allow");
                  if (isMcpTool(tool.name)) writeRules(ctx.project.id, "allow", [...allowed, tool.name]);
                  else if (tool.name === "run_command") {
                    const rule = commandRule(String(tool.args.command ?? ""));
                    if (rule) writeRules(ctx.project.id, "allow", [...allowed, rule]);
                  } else if (mode() === "ask") patch(id, { mode: "auto-edit" });
                }
                resolve(a);
              },
            },
          });
        }),
      exec: async (name, args, callId) => {
        // Web tools run on our server, like in chats (lib/tools/web-tools.ts).
        if (isWebTool(name)) {
          const r = await runWebTool(name, args, abort.signal);
          if (!r.ok) throw new Error(r.output.replace(/^Error: /, ""));
          return { output: r.output };
        }
        // Skills: a turned-off one isn't loaded, and a built-in (not replaced by the project's or user's own) comes from the app.
        if (name === "skill") {
          const want = String(args.name ?? "").toLowerCase();
          if (off.has(want)) throw new Error(`The skill ${want} is turned off. Skills: ${skills.map((k) => k.name).join(", ")}.`);
          const built = builtInSkill(want, custom);
          if (built && !args.file) return { output: `Skill "${built.name}". Follow these instructions:\n\n${built.body}` };
          if (built) throw new Error(`The built-in skill ${built.name} has no files.`);
        }
        if (isComputerTool(name)) return desktopCall<ToolRunResult>("computer:tool", { project: ctx.project.id, name, args, callId });
        if (isMcpTool(name)) return desktopCall<ToolRunResult>("code:mcp-call", { project: ctx.project.id, name, args, callId, hooks: prefs.hooks });
        const r = await desktopCall<ToolRunResult>("code:tool", { project: ctx.project.id, name, args, callId, hooks: prefs.hooks, format: prefs.format });
        // A subfolder's AGENTS.md, the first time the agent works below it. A subagent gets it too, but the main agent
        // hasn't seen it then, so it isn't marked as shown.
        const paths = prefs.nestedInstructions ? touchedPaths(name, args) : [];
        if (!paths.length) return r;
        const found = (
          await Promise.all(
            paths.map((path) => desktopCall<{ path: string; text: string }[]>("code:nested-instructions", { project: ctx.project.id, path }).catch(() => [])),
          )
        ).flat();
        return { ...r, output: withInstructions(r.output, found, callId.includes("/") ? new Set(shown) : shown) };
      },
      onTodos: (todos) => patch(id, { todos }),
      complete: streamCompletion,
      update: (next) => patch(id, { items: next }),
      signal: abort.signal,
    };
    let run = await runAgent(options);
    // turn_end hooks (docs/product/desktop.md#hooks): one that exits 2 sends its output back and the agent goes on,
    // at most TURN_END_ROUNDS times per message so a hook that always fails can't keep it running.
    for (let round = 0; prefs.hooks && run.end === "done" && !abort.signal.aborted && round <= TURN_END_ROUNDS; round++) {
      const last = [...run.items].reverse().find((it) => it.kind === "assistant");
      const r = await desktopCall<{ feedback: string | null; notes: string[] }>("code:hooks-turn-end", {
        project: ctx.project.id,
        reply: last?.kind === "assistant" ? last.text : "",
      }).catch((e: unknown) => ({ feedback: null, notes: [`turn_end hooks didn't run: ${e instanceof Error ? e.message : String(e)}`] }));
      const notes: AgentItem[] = r.notes.map((text) => ({ kind: "error", id: newId(), text }));
      if (!r.feedback || round === TURN_END_ROUNDS) {
        const stop: AgentItem[] = r.feedback ? [{ kind: "error", id: newId(), text: `A turn_end hook still reports a problem after ${TURN_END_ROUNDS} rounds:\n${r.feedback}` }] : [];
        if (notes.length || stop.length) patch(id, { items: [...run.items, ...notes, ...stop] });
        break;
      }
      run = await runAgent({
        ...options,
        items: [...run.items, ...notes, { kind: "user", id: newId(), text: `${r.feedback}\n\nA hook reported this when you finished. Fix it, then finish again.`, at: Date.now(), auto: "hook" }],
      });
    }
  } finally {
    left = abort.signal.aborted ? [] : (state.running[id]?.queue ?? []);
    setRun(id, null);
  }
  // Sent while the turn was ending (or while it waited on the user): the next message.
  if (left.length)
    await send(
      id,
      left.map((it) => (it.kind === "user" ? it.text : "")).join("\n\n"),
      ctx,
    );
}

/** Approves the proposed plan: back to the working mode, and the agent carries it out. */
export async function approvePlan(id: string, ctx: RunContext): Promise<void> {
  const s = state.sessions[id];
  if (!s) return;
  const workMode = s.workMode && s.workMode !== "plan" ? s.workMode : "ask";
  const items = s.items.map((it) => (it.kind === "plan" && it.status === "proposed" ? { ...it, status: "approved" as const } : it));
  patch(id, { items, mode: workMode });
  await send(id, "The plan is approved. Carry it out now, step by step, and check your work.", ctx);
}

/**
 * Rewinds a session to before the message after checkpoint `itemId`: the folder goes back to that
 * checkpoint and the conversation from there on is removed. Returns that message's text (for the composer).
 */
export async function rewind(id: string, itemId: string, project: CodeProject): Promise<string> {
  const s = state.sessions[id];
  if (!s || state.running[id]) return "";
  const at = s.items.findIndex((it) => it.id === itemId);
  const cp = s.items[at];
  if (!cp || cp.kind !== "checkpoint") return "";
  // A checkpoint is the whole folder: restoring it while another session works there would undo that work too.
  const busy = othersRunning(id, project.id);
  if (busy.length) throw new Error(`“${busy[0].title}” is working in this folder. Stop it before rewinding, so its edits aren't undone too.`);
  await desktopCall<string[]>("code:restore", { project: project.id, id: cp.snapshot });
  const next = s.items[at + 1];
  patch(id, { items: s.items.slice(0, at), todos: [] });
  return next?.kind === "user" ? (next.command ?? next.text) : "";
}

/** Other sessions running in the same folder (the same project id: a worktree session has its own). */
export const othersRunning = (id: string, projectId: string) =>
  Object.values(state.sessions).filter((x) => x.id !== id && state.running[x.id] && (x.workProjectId ?? x.projectId) === projectId);

/** The first checkpoint of a session: what "Review changes" compares against. */
export const firstCheckpoint = (s: CodeSession) => s.items.find((it): it is Extract<AgentItem, { kind: "checkpoint" }> => it.kind === "checkpoint") ?? null;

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

const mcpErrorsShown = new Map<string, string>();

/** The tools of every MCP server this project gets (the desktop app asks before a project's own servers start). */
export async function loadMcpTools(projectId: string): Promise<{ tools: McpToolInfo[]; servers: string[]; errors: { name: string; error: string }[] }> {
  try {
    const r = await desktopCall<{ servers: { name: string; tools: McpToolInfo[]; error: string | null }[] }>("code:mcp-tools", { project: projectId });
    return {
      tools: r.servers.flatMap((s) => s.tools),
      servers: r.servers.filter((s) => s.tools.length).map((s) => s.name),
      errors: r.servers.flatMap((s) => (s.error ? [{ name: s.name, error: s.error }] : [])),
    };
  } catch (e) {
    return { tools: [], servers: [], errors: [{ name: "(all)", error: e instanceof Error ? e.message : String(e) }] };
  }
}
export const loadMcpServers = (projectId?: string) => desktopCall<McpServerList>("code:mcp-servers", { project: projectId });
/** Saves your servers (encrypted values stay in the desktop app); throws the first problem. */
export const saveMcpServers = (servers: McpServerInput[]) => desktopCall<McpServerView[]>("code:mcp-save-user", { servers });
/** Forgets the approval of a project's MCP files and stops its servers. */
export const untrustMcp = (projectId: string) => desktopCall<boolean>("code:mcp-untrust", { project: projectId });
/** Stops the servers (one project's, or all); they start again on the next message. */
export const restartMcp = (projectId?: string) => desktopCall<boolean>("code:mcp-restart", { project: projectId });
