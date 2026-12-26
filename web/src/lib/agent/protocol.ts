/**
 * The agent protocol (docs/product/agent-host.md#the-protocol), experimental: the commands a client (the Code window,
 * later `ngtr` and a paired phone) sends to the agent host, and the events the host sends back. Every message is plain
 * JSON, so the same messages can cross a MessagePort, stdio or a socket. A client keeps its view of the sessions by
 * folding events into it with `applyEvent`; it never changes sessions itself. Pure, so it is tested.
 */

import type { WorkspaceContext } from "@/lib/chat/projects";
import type { MediaKind } from "@/lib/media/media";
import type { BrowserCallResult, BrowserLinkStatus } from "@/lib/browser/link";
import type { ModelInfo } from "@/lib/chat/api-client";
import type { CodeProject } from "@/lib/desktop/desktop-bridge";
import type { Attachment } from "@/types/chat";

import type { Automation, AutomationInput } from "./automations";
import type { GoalState } from "./goal";
import type { InstructionBaseline } from "./instruction-updates";
import type { AgentItem, Todo } from "./loop";
import type { Mode } from "./tools";

export const PROTOCOL = "agent-protocol/v1";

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
  /** The model variant it runs with (agents.ts MODEL_VARIANTS: fast, deep); unset: the model's own settings. */
  variant?: string;
  /** The custom agent it runs as (docs/product/code.md#custom-agents); unset: the default agent. */
  agent?: string;
  /**
   * The project the session's tools work in, when it isn't `projectId`: its own git worktree
   * (docs/product/code.md#worktrees). The session is still listed under `projectId`.
   */
  workProjectId?: string;
  /** The worktree's branch, shown in the session's header. */
  branch?: string;
  /**
   * A helper session: the lead session that started it for one part of a task (docs/product/code.md#helper-sessions).
   * It works in its own worktree (`workProjectId`), and the lead merges its branch.
   */
  lead?: string;
  /** Computer access: terminal commands and files outside the project, each asked about in the app (docs/product/code.md#computer-access). */
  computer?: boolean;
  /**
   * Only on this computer (docs/product/code.md#sessions-kept-to-this-computer): left out of sync and of what paired
   * phones and browsers see, and no remote command reaches it. Changed only at the computer (lib/pairing/remote-guard.ts).
   */
  local?: boolean;
  /**
   * The automation that started this session (docs/product/code.md#automations). No one is there to answer: only
   * saved rules apply, and a call that would need asking is denied.
   */
  automation?: string;
  /**
   * Skills of MCP servers this session loaded (docs/product/code.md#skills-from-mcp-servers): from the first one on,
   * every command is asked about, whatever the mode and the rules. Set by the host only.
   */
  mcpSkills?: string[];
  /** Goal mode's state (lib/agent/goal.ts): shown above the box while it runs and after it ends, until the next message. */
  goal?: GoalState;
  /** A turn ended that you haven't looked at: a dot in the sidebar until you open the session. */
  unread?: boolean;
  /**
   * How many rewinds Redo can put back (docs/product/code.md#rewind): set by the host while nothing new happened in the
   * session since the last one, gone after anything new or a restart of the host. Clients only read it.
   */
  redo?: number;
  /** Out of the sidebar's list (still found by search; docs/product/code.md#finding-past-work). */
  archived?: boolean;
  /**
   * Its tools run on a cloud computer with a copy of this public repository at this commit, not on this computer
   * (docs/product/cloud-coding.md#sessions-on-the-cloud-computer). Set once, before the first message, and never
   * cleared: when the cloud computer ends, the tools are refused rather than run here.
   */
  cloud?: { repo: string; commit: string };
  /** What plugins' `sessionStart` hooks gave when the session's first turn started: added to its instructions each turn. */
  pluginContext?: string;
  /** The instructions its system prompt is built from and what the model was told since (lib/agent/instruction-updates.ts). */
  instructionBaseline?: InstructionBaseline;
  /**
   * The project map in its system prompt (docs/product/code.md#project-map), made at its first turn and again after
   * a compaction (`compaction` is the latest one then), so the prompt stays the same between and the cache keeps matching.
   */
  projectMap?: { text: string | null; compaction: string | null };
  /** The project's own checks in its system prompt (docs/product/code.md#project-checks), kept the same way as the map. */
  projectChecks?: { text: string | null; compaction: string | null };
  /**
   * A turn is running (docs/product/code.md#after-a-crash): written to disk as soon as it starts and cleared when it
   * ends, so one found on load means the app stopped mid-turn. `attempts` counts turns already started to recover it.
   */
  claim?: { ctx: RunContext; attempts: number };
}

export type Approval = "once" | "always" | "deny";

/**
 * What a rewind puts back (docs/product/code.md#rewind): files and conversation together, the conversation only
 * (files stay as they are; works without a checkpoint), or the files only (the conversation stays, with a note).
 */
export type RewindRestore = "all" | "conversation" | "files";

/** What a turn needs from the window that started it: the project, the model and how to reach it. */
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
  /** What the user's providers can make (lib/media/media.ts `mediaKinds`): offers generate_image / generate_video. */
  media?: MediaKind[];
  /** The NeuralGTR project this folder is linked to: its instructions and memories (lib/chat/projects.ts, docs/product/web.md#projects). */
  workspace?: WorkspaceContext;
}

/** A running turn, as clients see it. */
export interface RunView {
  /**
   * The tool call waiting for the user's answer. `ask` names this one question: a `run_script` asks once per call inside it,
   * each time as the same tool call. An older host doesn't send it.
   */
  pending: { toolId: string; ask?: string } | null;
  /** Messages sent while the turn runs, not yet taken by it (docs/product/code.md#steering). */
  queue: AgentItem[];
}

/** Which question waits, to tell it from the next; an older host names only the tool call. */
export const questionOf = (p: RunView["pending"] | undefined): string | null => (p ? (p.ask ?? p.toolId) : null);

/**
 * A custom command's front matter for the turn it sends (docs/product/code.md#custom-commands): the agent it runs
 * as, its model (`id#variant` allowed), or with `subagent` a background helper that reports back (then `agent` names
 * the subagent and `model` is the helper's).
 */
export interface CommandRun {
  agent?: string;
  model?: string;
  subagent?: boolean;
}

/** Session fields a client may change with `session.set`. */
export type SessionSettings = Partial<Pick<CodeSession, "title" | "model" | "variant" | "agent" | "computer" | "mode" | "unread" | "archived" | "local">>;

export type HostCommand =
  | { type: "session.create"; session: CodeSession }
  | { type: "session.delete"; id: string }
  | { type: "session.set"; id: string; set: SessionSettings }
  /** Makes a new session one whose tools run on a cloud computer (`CodeSession.cloud`); only before its first message. */
  | { type: "session.cloud"; id: string; cloud: { repo: string; commit: string } }
  /** `goal`: `text` is an objective to work toward across turns (docs/product/code.md#goal-mode). */
  | { type: "session.send"; id: string; text: string; ctx: RunContext; attachments?: Attachment[]; command?: string; goal?: boolean; run?: CommandRun }
  /** `queue`: keep it for when the turn ends (the next message) instead of adding it before the next step. */
  | { type: "session.steer"; id: string; text: string; queue?: boolean }
  | { type: "session.stop"; id: string }
  /** Stops one subagent (its `task` call's item id) and everything it started; the turn goes on without it. */
  | { type: "session.stop-subagent"; id: string; toolId: string }
  /** A tool an MCP app asks its server for (docs/product/code.md#mcp-apps); `toolId`: the call that showed the app. */
  | { type: "session.mcp-app-call"; id: string; toolId: string; tool: string; args: Record<string, unknown> }
  /** `ask`: the question it is for (`RunView.pending`), so a late answer is dropped instead of answering the next one. */
  | { type: "session.answer"; id: string; ask?: string; approval: Approval }
  | { type: "session.approve-plan"; id: string; ctx: RunContext }
  /** `itemId`: a checkpoint, or a user message (the checkpoint before it, if any, is used). `restore`: default "all". */
  | { type: "session.rewind"; id: string; itemId: string; project: CodeProject; restore?: RewindRestore }
  /** Puts back what the last rewind took (the messages, and the folder as it was), while `redo` says there is one. */
  | { type: "session.redo"; id: string; project: CodeProject }
  /** Folds the session's earlier work into a checkpoint now, between turns (docs/product/code.md#compaction). */
  | { type: "session.compact"; id: string; ctx: RunContext }
  /** Sessions saved somewhere else (the page's IndexedDB, before the host kept them): added unless the host has them. */
  | { type: "sessions.import"; sessions: CodeSession[] }
  /** Adds an automation, or changes the one with this id. */
  | { type: "automation.save"; automation: AutomationInput }
  | { type: "automation.delete"; id: string }
  /** Runs an automation now, outside its schedule (it still counts against the daily cap). */
  | { type: "automation.run"; id: string }
  /**
   * The window's NeuralGTR projects as each linked Code project's context, by Code project id (lib/chat/projects.ts
   * `readWorkspaces`): automations and `ngtr` in those folders get it without the window (docs/product/web.md#projects).
   * No paired device may send it (lib/pairing/pairing.ts).
   */
  | { type: "workspaces.set"; workspaces: Record<string, WorkspaceContext> }
  /** The link to the user's own browser (the extension, docs/product/browser-extension.md#connecting-the-desktop-app-and-ngtr). */
  | { type: "browser.status" }
  | { type: "browser.pair" }
  | { type: "browser.pair-cancel" }
  /** A desktop chat's call to the user's browser (chats in the browser talk to the extension themselves). */
  | { type: "browser.call"; tool: string; args: Record<string, unknown> };

/** Every command type, for checking a message that comes in over a transport. */
export const COMMAND_TYPES: ReadonlySet<HostCommand["type"]> = new Set([
  "session.create",
  "session.delete",
  "session.set",
  "session.cloud",
  "session.send",
  "session.steer",
  "session.stop",
  "session.stop-subagent",
  "session.mcp-app-call",
  "session.answer",
  "session.approve-plan",
  "session.rewind",
  "session.redo",
  "session.compact",
  "sessions.import",
  "automation.save",
  "automation.delete",
  "automation.run",
  "workspaces.set",
] satisfies HostCommand["type"][]);

/** What each command resolves to. */
export interface HostResults {
  "session.create": void;
  "session.delete": void;
  "session.set": void;
  "session.cloud": void;
  "session.send": void;
  /** False when nothing is running: send the message instead. */
  "session.steer": boolean;
  "session.stop": void;
  /** False when it isn't running any more. */
  "session.stop-subagent": boolean;
  /** The server's own result. */
  "session.mcp-app-call": Record<string, unknown>;
  "session.answer": void;
  "session.approve-plan": void;
  /** The text of the message rewound to, for the composer. */
  "session.rewind": string;
  /**
   * False when the conversation came back but the files couldn't: the rewind changed them and no checkpoint of the
   * folder could be taken before it.
   */
  "session.redo": boolean;
  /** False when there is no earlier work to fold yet. */
  "session.compact": boolean;
  /** How many sessions were added. */
  "sessions.import": number;
  /** The saved automation (with its id and next run). */
  "automation.save": Automation;
  "automation.delete": void;
  /** The id of the session the run started, or null when it couldn't start now (the reason is in its last run). */
  "automation.run": string | null;
  "workspaces.set": void;
  "browser.status": BrowserLinkStatus;
  /** The status with the new pairing code. */
  "browser.pair": BrowserLinkStatus;
  "browser.pair-cancel": void;
  "browser.call": BrowserCallResult;
}

/** The fields of a session that changed; null for one that was cleared. */
export type SessionChange = { [K in keyof Omit<CodeSession, "id" | "items">]?: CodeSession[K] | null };

/**
 * Events carry a `seq` that grows by one with each event the host sends. A client ignores one it already has, so a
 * client that reconnects can be sent everything after the last `seq` it saw.
 */
export type HostEvent =
  | { type: "sessions.loaded"; seq: number; sessions: CodeSession[] }
  | { type: "session.put"; seq: number; session: CodeSession }
  /**
   * `change`: null clears a field, since JSON leaves out one that is undefined. `items`: the session's items from index
   * `from` on are replaced by these (the ones before are unchanged).
   */
  | { type: "session.changed"; seq: number; id: string; change: SessionChange; items?: { from: number; items: AgentItem[] } }
  | { type: "session.deleted"; seq: number; id: string }
  | { type: "run.changed"; seq: number; id: string; run: RunView | null }
  /** The whole list of automations, after any change (a few at most, so not a delta). */
  | { type: "automations.changed"; seq: number; automations: Automation[] };

export interface HostView {
  loaded: boolean;
  sessions: Record<string, CodeSession>;
  running: Record<string, RunView>;
  automations: Automation[];
  seq: number;
}

export const emptyView = (): HostView => ({ loaded: false, sessions: {}, running: {}, automations: [], seq: 0 });

/** Where `next` first differs from `prev` (by reference: the loop keeps unchanged items as they are). */
export function firstChange(prev: readonly AgentItem[], next: readonly AgentItem[]): number {
  const n = Math.min(prev.length, next.length);
  let i = 0;
  while (i < n && prev[i] === next[i]) i++;
  return i;
}

/** The client's view after `ev`. An event it already has (an older or equal `seq`) leaves the view as it is. */
export function applyEvent(view: HostView, ev: HostEvent): HostView {
  if (ev.seq <= view.seq) return view;
  const seq = ev.seq;
  switch (ev.type) {
    case "sessions.loaded": {
      const sessions = { ...view.sessions };
      for (const s of ev.sessions) sessions[s.id] ??= s;
      return { ...view, seq, loaded: true, sessions };
    }
    case "session.put":
      return { ...view, seq, sessions: { ...view.sessions, [ev.session.id]: ev.session } };
    case "session.changed": {
      const s = view.sessions[ev.id];
      if (!s) return { ...view, seq };
      const items = ev.items ? [...s.items.slice(0, ev.items.from), ...ev.items.items] : s.items;
      const next = { ...s, ...ev.change, items };
      for (const k of Object.keys(ev.change) as (keyof SessionChange)[]) if (next[k] === null) delete next[k];
      return { ...view, seq, sessions: { ...view.sessions, [ev.id]: next as CodeSession } };
    }
    case "session.deleted": {
      const { [ev.id]: _gone, ...sessions } = view.sessions;
      const { [ev.id]: _run, ...running } = view.running;
      void _gone;
      void _run;
      return { ...view, seq, sessions, running };
    }
    case "run.changed": {
      const running = { ...view.running };
      if (ev.run) running[ev.id] = ev.run;
      else delete running[ev.id];
      return { ...view, seq, running };
    }
    case "automations.changed":
      return { ...view, seq, automations: ev.automations };
  }
}
