/**
 * The agent host (docs/product/agent-host.md): owns NeuralGTR Code's sessions and runs their turns. Clients drive it
 * only through protocol commands (`handle`) and see it only through protocol events (`subscribe`), so the same host
 * can run in the page today and in a background process later. Everything outside it (the desktop app's tools, the
 * model, settings, rules, storage) comes in through `HostEnv`; nothing here touches the window, React or storage.
 */

import type { BrowserHas } from "@/lib/browser/agent-browser";
import type { ScriptPage } from "@/lib/browser/state";
import { readWorkspaces, workspaceInstructions, type WorkspaceContext } from "@/lib/chat/projects";
import { generateMedia, madeNote } from "@/lib/media/client";
import { isMediaTool, mediaPath } from "@/lib/media/media";
import type { CodeProject, ToolRunResult } from "@/lib/desktop/desktop-bridge";
import { identityBlock } from "@/lib/models/identity";
import { productsBlock } from "@/lib/models/products";
import { parseExternalId } from "@/lib/models/providers";
import { isUserBrowserTool } from "@/lib/browser/tools";
import { isComputerTool } from "@/lib/desktop/computer";
import { isScreenTool } from "@/lib/desktop/screen";
import { isWebTool, type runWebTool } from "@/lib/tools/web-tools";
import type { Attachment } from "@/types/chat";
import type { ModelInfo } from "@/lib/chat/api-client";

import { AUTOMATION_HISTORY, MAX_AUTOMATIONS, MAX_AUTOMATION_STEPS, blockedReason, checkInput, counted, cutShort, dayOf, eventDue, eventNote, nextRun, pend, scriptLine, type Automation, type AutomationRun, type AutomationSignal, type AutomationWatch, type Pending } from "./automations";
import { MODEL_VARIANTS, agentStatements, commandRun, mainAgents, resolveAgents, splitModel, subagents as subagentsOf, taskAllowed, variantFields, type AgentDef, type AgentFile } from "./agents";
import { allSkills, builtInSkill, loadedMcpSkill, type CustomList } from "./commands";
import type { CodeSettings } from "./code-settings";
import { RUN_MS } from "@/lib/cloud/worker-tools";
import { isLocalLabel } from "@/lib/models/local-label";
import { shownInstructions, touchedPaths, withInstructions } from "./instructions";
import { SUBAGENT_STOPPED, filesRestoredNote, newId, runAgent, type AgentItem, type BackgroundJob, type RunOptions, type RunScript } from "./loop";
import { canCompact, sessionTranscript, startCompaction } from "./compaction";
import { limitState } from "./limits";
import { settleInstructions } from "./instruction-updates";
import { goalActive, goalCheckPrompt, goalContinue, goalMessage, goalTransition, madeProgress, parseVerdict, startGoal, type GoalState } from "./goal";
import { mentionedFiles } from "./mentions";
import { agentSystemPrompt, fitInstructions, referenceMentions, subagentSystemPrompt } from "./prompt";
import { searchSessions, sessionSearchReport, type HitField } from "./session-search";
import { formatter, translator } from "@/lib/i18n/core";
import { allowedMode, readPolicy } from "@/lib/managed-policy";

import { decide, hiddenBy, policyList, readStatements, refusalText, rulesOwner, teamStatements } from "./policy";
import {
  firstChange,
  type Approval,
  type CodeSession,
  type CommandRun,
  type HostCommand,
  type HostEvent,
  type HostResults,
  type HostView,
  type SessionChange,
  type RewindRestore,
  type RunContext,
  type RunView,
} from "./protocol";
import {
  MAX_HELPERS,
  MAX_RUNNING_HELPERS,
  MAX_TEAM_WAKES,
  MESSAGE_CHARS,
  WAIT_MINUTES,
  boardReport,
  findSession,
  heldConflict,
  heldFiles,
  heldRefusal,
  helperBrief,
  helperEndedLine,
  mailLine,
  waitCycle,
  waitReport,
  wakeNote,
  type BoardEntry,
} from "./team";
import { pluginHooks, type PluginInfo } from "./plugins";
import type { BrowserLink } from "./node/browser-link";
import type { ScriptEngine } from "./script";
import { subagentTree } from "./subagent-tree";
import { cacheWarmer } from "./cache-warm";
import { cacheLifetime } from "./cache-warm-machine";
import { CLOUD_SESSION_TOOLS, NOT_FORMATTED, NO_SANDBOX, SESSION_TOOLS, TEAM_TOOLS, alwaysKeeps, askedEveryTime, commandRule, isBrowserTool, isMcpTool, needsApproval, toolKind, type McpToolInfo } from "./tools";

/** A picture made in Code is also kept on its card up to this size, like a shared artifact (desktop/src/code/tools.ts). */
const ARTIFACT_IMAGE_BYTES = 4_000_000;
/** What the user reads when a call of theirs fails. What the model reads stays in English. */
const say = translator("code");

export interface HostEnv {
  /** A call to the desktop app's main process (tools, checkpoints, MCP, hooks). */
  call: <T>(channel: string, arg?: unknown) => Promise<T>;
  /** One streamed model request. */
  complete: RunOptions["complete"];
  /** web_search and fetch_url (lib/tools/web-tools.ts). */
  webTool: typeof runWebTool;
  /** Describes images for a model that can't see them (lib/chat/image-describe.ts). */
  describe: (attachments: Attachment[], describer: ModelInfo, signal: AbortSignal) => Promise<Attachment[]>;
  /** Settings → Code, read fresh every turn. */
  settings: () => CodeSettings;
  /** Skills turned off in Settings → Skills. */
  skillsOff: () => Set<string>;
  /** Each project's permission rules, "allow …" / "deny …" in order (docs/product/code.md#permission-rules). */
  rules: { read: (projectId: string) => string[]; write: (projectId: string, rules: readonly string[]) => void };
  store: {
    loadAll: () => Promise<CodeSession[]>;
    put: (s: CodeSession) => Promise<void>;
    delete: (id: string) => Promise<void>;
    /** A full-text index of the sessions, when the store keeps one (lib/agent/node/search-index.ts); null: search in memory. */
    search?: (query: string, projectId: string, limit: number) => { id: string; field: HitField; snippet: string }[] | null;
  };
  /** Told why sessions can't be saved (a full disk), once, and null when every one is saved again. */
  unsaved?: (error: string | null) => void;
  /**
   * Continue turns the app stopped in the middle of (a crash or quit) when the sessions load
   * (docs/product/code.md#after-a-crash). Only for a host that is the one owner of its store: several `ngtr`
   * processes share theirs, and one must not take over another's running turn.
   */
  recover?: boolean;
  /**
   * Code mode's runner (docs/product/code.md#code-mode). Only the desktop agent host's Node process has the QuickJS
   * engine (lib/agent/node/script-engine.ts), so the web app never offers `run_script`.
   */
  runScript?: RunScript;
  /** The engine plugins' hooks run in (docs/product/code.md#plugins); without it plugins' hooks don't run. */
  pluginEngine?: ScriptEngine;
  /**
   * Where automations are kept (docs/product/code.md#automations). Only a host that keeps running without a window
   * (the desktop app's background process) has them; without it the automation commands fail.
   */
  automations?: { load: () => Promise<Automation[]>; save: (list: Automation[]) => Promise<void> };
  /**
   * Where the linked Code projects' context is kept (`workspaces.set`), for automations, which run without the window,
   * and for `ngtr`, which reads the same file. Only the desktop app's background process has it.
   */
  workspaces?: { load: () => Promise<Record<string, WorkspaceContext> | null>; save: (map: Record<string, WorkspaceContext>) => Promise<void> };
  /**
   * Which app this host runs in, for what the model is told about where it runs (lib/models/products.ts `runsIn`): the
   * desktop app's background process, ngtr, or the browser app's page; the desktop app when unset.
   */
  app?: "desktop" | "ngtr" | "web";
  /** The desktop app runs the agent's browser (`code:browser`); `ngtr` has none. */
  browser?: boolean | BrowserHas;
  /** The desktop app keeps the projects' worktrees, so the agent gets its worktree tools (`code:agent-worktree-*`); `ngtr` doesn't. */
  worktrees?: boolean;
  /**
   * The link to the user's own browser through the extension (node/browser-link.ts; docs/product/browser-extension.md):
   * its tools are offered while a browser is paired. Each Node host (the desktop app's background process, ngtr) has its own.
   */
  userBrowser?: BrowserLink;
}

export interface AgentHost {
  handle<C extends HostCommand>(cmd: C): Promise<HostResults[C["type"]]>;
  subscribe(fn: (ev: HostEvent) => void): () => void;
  /** Loads the saved sessions once (`sessions.loaded`). */
  load(): Promise<void>;
  /** Everything a client that attaches now needs (a window opened while turns run); events after `seq` follow. */
  snapshot(): HostView;
  /**
   * The events after `seq`, for a client that reconnects (a reopened window, a phone back on Wi-Fi), or null when they
   * are older than the host keeps: then the client takes a `snapshot` instead.
   */
  since(seq: number): HostEvent[] | null;
  /**
   * Before the program ends: writes what the save delay still holds back, then saves nothing more, so what the ending
   * does to a running turn isn't kept and the turn can go on at the next start.
   */
  close(): Promise<void>;
}

/**
 * The AGENTS.md of a cloud computer's copy, read there (docs/product/cloud-coding.md#sessions-on-the-cloud-computer):
 * the file's text without read_file's line numbers, or null when it has none or the computer can't be reached.
 */
async function cloudInstructions(call: (name: string, args: Record<string, unknown>) => Promise<ToolRunResult>): Promise<string | null> {
  try {
    const r = await call("read_file", { path: "AGENTS.md", limit: 2000 });
    const text = r.output
      .split("\n")
      .filter((l) => !/^\[\d+ more lines; read on with offset \d+\]$/.test(l))
      .map((l) => l.replace(/^\s*\d+\t/, ""))
      .join("\n");
    return text.trim() && text !== "(empty file)" ? text : null;
  } catch {
    return null;
  }
}

/** How many recent events the host keeps for clients that reconnect. */
const REPLAY = 2000;
/** How often the host looks for automations that are due. */
const AUTOMATION_TICK_MS = 30_000;
/** Sessions kept per automation; older runs' sessions are deleted when a new run starts. */
const AUTOMATION_SESSIONS_KEPT = 20;

/** Told to the agent in place of an approval when no one is there (an automation run). */
export const UNATTENDED =
  "No one is at the computer to approve this (it is an automation run): only the project's saved rules apply. Do what you can without this call, and say in your final answer what needed approval.";

interface Run {
  abort: AbortController;
  pending: { toolId: string; ask: string; resolve: (a: Approval) => void } | null;
  queue: AgentItem[];
  /** The folder the turn works in, and where its items start: the files it edited from there on are held (team.ts). */
  ctx: RunContext;
  from: number;
}

/** What `send` takes besides the text. `from`: the session that sent it (a lead's brief); `auto`: a note, not a message. */
interface SendOptions {
  attachments?: Attachment[];
  command?: string;
  goal?: boolean;
  auto?: "team" | "recovery";
  /** From the app, given to the agent right before the message (the events that started an automation). */
  note?: string;
  from?: { id: string; title: string };
  /** Turns already started to recover this one (`CodeSession.claim`). */
  attempts?: number;
  /** A custom command's front matter (docs/product/code.md#custom-commands): the agent and model this turn runs with, or a background helper. */
  run?: CommandRun;
}

/** Turns started to recover one that the app stopped in the middle of, before giving up (docs/product/code.md#after-a-crash). */
export const MAX_RECOVERY_ATTEMPTS = 2;

/** What the agent is told when its turn continues after the app stopped in the middle of it. */
export const RECOVERY_NOTE =
  "(Sent by NeuralGTR Code, not the user.) The app stopped in the middle of your last turn (it crashed or was quit). Tool calls that were still running are marked stopped: they may or may not have taken effect, so check the files or state before you redo one. Then carry on with the user's task from where it stopped.";

/** A note for a session from another one, given to its agent between steps (or when it's woken). */
interface Mail {
  from: string;
  line: string;
  /** A helper's turn ended: wait_for_sessions reports that itself, so the note is dropped then. */
  ended?: boolean;
}

/** How many times turn_end hooks may send the agent back to work for one message. */
const TURN_END_ROUNDS = 3;

/** A tool that was waiting or running (also inside a subagent, or a subagent in the background) when the app closed didn't finish. */
function unfinishedStopped(items: AgentItem[]): AgentItem[] {
  // A checkpoint that was being written is dropped: the next one covers the same work.
  return items.filter((it) => it.kind !== "compaction" || it.status !== "running").map((it) =>
    it.kind !== "tool"
      ? it
      : {
          ...it,
          ...(it.status === "waiting" || it.status === "running" ? { status: "stopped" as const } : {}),
          ...(it.sub ? { sub: unfinishedStopped(it.sub) } : {}),
          ...(it.background?.status === "running" ? { background: { ...it.background, status: "stopped" as const } } : {}),
        },
  );
}

/** Background subagents running at once in one session (docs/product/code.md#subagents-in-the-background). */
export const MAX_BACKGROUND_SUBAGENTS = 4;
/** How much of a background subagent's report the note to the agent carries. */
const BACKGROUND_REPORT_CHARS = 20_000;

/** A background subagent: its own signal, and what the host lays over its `task` item (steps, status, report). */
interface BackgroundRun {
  abort: AbortController;
  /** Stopped by itself, not with the session's turn: the agent is told. */
  alone?: true;
  state: { sub: AgentItem[]; background: NonNullable<Extract<AgentItem, { kind: "tool" }>["background"]>; subagent?: Extract<AgentItem, { kind: "tool" }>["subagent"] };
}

/** How long after a save that failed the next one is tried. */
const RETRY_MS = 5000;
/** A session is saved once nothing changed for this long, and at the latest this long after its first unsaved change: a reply changes it all the time. */
const SAVE_MS = 600;
const SAVE_WITHIN_MS = 3000;

export function createHost(env: HostEnv): AgentHost {
  const sessions = new Map<string, CodeSession>();
  const runs = new Map<string, Run>();
  // Background subagents per session (by their task item's id), and the endings the agent hasn't been told about yet.
  const background = new Map<string, Map<string, BackgroundRun>>();
  const endings = new Map<string, string[]>();
  const listeners = new Set<(ev: HostEvent) => void>();
  const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Set with the first change that isn't saved yet, and not moved by later ones. */
  const latestSaves = new Map<string, ReturnType<typeof setTimeout>>();
  const dropTimers = (id: string) => {
    for (const timers of [saveTimers, latestSaves]) {
      clearTimeout(timers.get(id));
      timers.delete(id);
    }
  };
  /** Sessions whose last save failed: tried again until it works. */
  const failing = new Set<string>();
  const writes = new Set<Promise<void>>();
  let closing = false;
  const mcpErrorsShown = new Map<string, string>();
  // Problems with a project's references.json, shown once each (docs/product/code.md#references).
  const referenceNotesShown = new Set<string>();
  /** Keep-alives for providers' prompt caches between turns (docs/product/code.md#cache-warming). */
  const warmer = cacheWarmer();
  let seq = 0;
  let loading: Promise<void> | null = null;
  let loaded = false;
  let automations: Automation[] = [];
  /** The window's latest context per linked Code project; null until it's known, when automations keep their own. */
  let workspaces: Record<string, WorkspaceContext> | null = null;
  // Sessions that work together (lib/agent/team.ts): each session's last run context (to wake it), notes from other
  // sessions not yet given to its agent, the sessions each one waits for, and the turns a team started on its own.
  const ctxs = new Map<string, RunContext>();
  const mail = new Map<string, Mail[]>();
  const waits = new Map<string, { targets: string[]; done: () => void }>();
  const wakes = new Map<string, number>();

  // Events go out with the `seq` added here, so every event has one and they only ever grow.
  type EventBody = HostEvent extends infer E ? (E extends HostEvent ? Omit<E, "seq"> : never) : never;
  const recent: HostEvent[] = [];
  const emit = (ev: EventBody) => {
    const full = { ...ev, seq: ++seq } as HostEvent;
    recent.push(full);
    if (recent.length > REPLAY) recent.splice(0, recent.length - REPLAY);
    for (const fn of listeners) fn(full);
  };

  /** Streaming flags aren't saved: a reloaded session isn't running. */
  const stored = (s: CodeSession): CodeSession => ({ ...s, items: s.items.map((it) => (it.kind === "assistant" ? { ...it, streaming: false } : it)) });
  const settled = (id: string) => {
    if (failing.delete(id) && !failing.size) env.unsaved?.(null);
  };
  const save = (id: string) => {
    dropTimers(id);
    const s = sessions.get(id);
    if (!s || closing) return;
    const write = env.store
      .put(stored(s))
      .then(
        () => settled(id),
        (e: unknown) => {
          // Deleted meanwhile, or the app is closing.
          if (!sessions.has(id) || closing) return;
          if (!failing.size) env.unsaved?.(e instanceof Error ? e.message : String(e));
          failing.add(id);
          if (!saveTimers.has(id)) saveTimers.set(id, setTimeout(() => save(id), RETRY_MS));
        },
      )
      .finally(() => writes.delete(write));
    writes.add(write);
  };
  const persist = (id: string) => {
    clearTimeout(saveTimers.get(id));
    if (closing) return;
    saveTimers.set(
      id,
      setTimeout(() => save(id), SAVE_MS),
    );
    if (!latestSaves.has(id)) latestSaves.set(id, setTimeout(() => save(id), SAVE_WITHIN_MS));
  };

  // A turn's own copy of its items still has a background subagent's task item as it started: what the subagent did since
  // is laid over it on every change, so neither the turn nor the subagent undoes the other's updates.
  const overlay = (id: string, items: AgentItem[]): AgentItem[] => {
    const jobs = background.get(id);
    // Always a new array: a turn keeps mutating its own list (push, splice), so storing that same array would make the
    // next patch compare the list with itself and send the view nothing.
    if (!jobs?.size) return [...items];
    return items.map((it) => {
      const job = it.kind === "tool" ? jobs.get(it.id) : undefined;
      return job ? ({ ...it, ...job.state } as AgentItem) : it;
    });
  };

  /**
   * What Redo puts back for each session, the latest rewind last: the session as it was before it, and a checkpoint of
   * the folder taken just before its files changed (null when the files didn't change, or no checkpoint could be taken).
   * Kept in memory only; `redo` on the session says how many there are.
   */
  const redoStacks = new Map<string, { session: CodeSession; snapshot: string | null; files: boolean }[]>();

  const pushRedo = (id: string, entry: { session: CodeSession; snapshot: string | null; files: boolean }) => {
    const stack = redoStacks.get(id) ?? [];
    stack.push(entry);
    redoStacks.set(id, stack);
    return stack.length;
  };

  const patch = (id: string, change: Partial<CodeSession>) => {
    const s = sessions.get(id);
    if (!s) return;
    // Anything new in the conversation ends what Redo can put back, as in an editor; a rewind or redo says its own count.
    if (change.items && !("redo" in change) && redoStacks.delete(id)) change = { ...change, redo: undefined };
    if (change.items) change = { ...change, items: overlay(id, change.items) };
    const { items, ...rest } = change;
    const next = { ...s, ...change, updatedAt: Date.now() };
    sessions.set(id, next);
    const from = items ? firstChange(s.items, items) : 0;
    const sent = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v ?? null])) as SessionChange;
    emit({ type: "session.changed", id, change: { ...sent, updatedAt: next.updatedAt }, ...(items ? { items: { from, items: items.slice(from) } } : {}) });
    persist(id);
  };

  const view = (r: Run): RunView => ({ pending: r.pending ? { toolId: r.pending.toolId, ask: r.pending.ask } : null, queue: r.queue });
  const setRun = (id: string, r: Run | null) => {
    if (r) runs.set(id, r);
    else runs.delete(id);
    emit({ type: "run.changed", id, run: r ? view(r) : null });
    // A session waiting for others goes on once none of them is working (one waiting for the user counts as stopped).
    for (const w of waits.values()) if (w.targets.every((t) => !runs.get(t) || runs.get(t)?.pending)) w.done();
  };

  /** Starts a background subagent for a session's turn (loop.ts `background`); returns why it can't, or null. */
  const startBackground = (id: string, job: BackgroundJob): string | null => {
    const jobs = background.get(id) ?? new Map<string, BackgroundRun>();
    const running = [...jobs.values()].filter((j) => j.state.background.status === "running").length;
    if (running >= MAX_BACKGROUND_SUBAGENTS)
      return `Not started: ${MAX_BACKGROUND_SUBAGENTS} background subagents are already running in this session. Wait until one ends, or run this one without background.`;
    const bg: BackgroundRun = { abort: new AbortController(), state: { sub: [], background: { status: "running" } } };
    jobs.set(job.toolId, bg);
    background.set(id, jobs);
    const update = (change: Partial<BackgroundRun["state"]>) => {
      bg.state = { ...bg.state, ...change };
      const s = sessions.get(id);
      if (s) patch(id, { items: s.items });
    };
    void job
      .run(bg.abort.signal, (sub) => update({ sub }))
      .catch((e: unknown): Awaited<ReturnType<BackgroundJob["run"]>> => ({ ok: false, output: e instanceof Error ? e.message : String(e) }))
      .then((r) => {
        const status = bg.abort.signal.aborted ? "stopped" : r.ok ? "done" : "error";
        // An editing subagent's branch, so resuming it goes on there.
        update({ background: { status, report: r.output }, ...(r.branch && job.subagent ? { subagent: { ...job.subagent, branch: r.branch } } : {}) });
        if ((status === "stopped" && !bg.alone) || !sessions.has(id)) return;
        // Told at the agent's next step, or with the next message when the session is idle (like a background command).
        const report = r.output.length > BACKGROUND_REPORT_CHARS ? `${r.output.slice(0, BACKGROUND_REPORT_CHARS)}\n[report cut]` : r.output;
        endings.set(id, [...(endings.get(id) ?? []), `The background subagent "${job.description}" ${bg.alone ? `was stopped. ${SUBAGENT_STOPPED}` : `${status === "done" ? "ended" : "failed"}. Its report:`}\n${report}\n`]);
        if (!runs.has(id)) patch(id, { unread: true });
      });
    return null;
  };

  const stop = (id: string) => {
    // Background subagents stop with the session's turn (and on their own when no turn runs).
    for (const bg of background.get(id)?.values() ?? []) bg.abort.abort();
    const r = runs.get(id);
    if (r) {
      // What the turn hadn't taken goes with it. What is sent from here on, while the turn still ends, is the next message.
      if (r.queue.length) setRun(id, { ...r, queue: [] });
      r.abort.abort();
      r.pending?.resolve("deny");
    }
    abortCalls(sessions.get(id)?.items ?? [], "", true);
  };

  /**
   * A command that is running ends too (its whole process group). Calls of a subagent, and of the ones it started, run
   * under their parents' ids (loop.ts runSubagent); a script's under its own. `within`: true for every call, or the
   * `task` item only whose calls end.
   */
  const abortCalls = (items: readonly AgentItem[], under: string, within: true | string): void => {
    for (const it of items) {
      if (it.kind !== "tool") continue;
      const callId = `${under}${it.callId}`;
      if (within === true && it.status === "running") void env.call("code:abort", { callId }).catch(() => undefined);
      if (it.sub) abortCalls(it.sub, it.name === "task" ? `${callId}/` : under, within === it.id ? true : within);
    }
  };

  // The subagents at work in the foreground or under another one, by their `task` item's id: each can be stopped by itself.
  const subagentStops = new Map<string, Map<string, AbortController>>();
  const subagentStop = (id: string) => (toolId: string) => {
    const stops = subagentStops.get(id) ?? new Map<string, AbortController>();
    const abort = new AbortController();
    subagentStops.set(id, stops.set(toolId, abort));
    return {
      signal: abort.signal,
      done: () => {
        stops.delete(toolId);
        if (!stops.size && subagentStops.get(id) === stops) subagentStops.delete(id);
      },
    };
  };
  const stopSubagent = (id: string, toolId: string): boolean => {
    const bg = background.get(id)?.get(toolId);
    const running = bg?.state.background.status === "running" ? bg.abort : subagentStops.get(id)?.get(toolId);
    if (!running || running.signal.aborted) return false;
    if (bg && running === bg.abort) bg.alone = true;
    running.abort();
    abortCalls(sessions.get(id)?.items ?? [], "", toolId);
    return true;
  };

  /**
   * A tool call an MCP app makes (docs/product/code.md#mcp-apps). The session's own, your own and the team's rules refuse
   * it like the model's; the desktop app then finds the tool on the app's server alone, and asks the user.
   */
  const mcpAppCall = async (id: string, toolId: string, tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const s = sessions.get(id);
    const item = s?.items.find((it) => it.id === toolId);
    if (!s || item?.kind !== "tool" || !item.app) throw new Error(say("hostErrors.appGone"));
    const prefs = env.settings();
    if (!prefs.mcp) throw new Error(say("hostErrors.mcpOff"));
    const call = { project: s.projectId, name: item.name, tool, args };
    const { name, rules } = await env.call<{ name: string; rules: string }>("code:mcp-app-call", { ...call, find: true });
    const policy = readPolicy(await env.call<{ policy: unknown }>("code:managed-policy").then((r) => r?.policy, () => null));
    if (policy?.error) throw new Error(policy.error);
    const rule = decide(policyList({ project: readStatements(env.rules.read(rules)), user: readStatements(prefs.rules), team: teamStatements(policy) }), name, args);
    if (rule?.effect === "deny") throw new Error(refusalText(rule, name));
    return env.call<Record<string, unknown>>("code:mcp-app-call", { ...call, hooks: prefs.hooks });
  };

  const loadCustom = (projectId: string) => env.call<CustomList>("code:custom", { project: projectId }).catch(() => ({ skills: [], commands: [] }) as CustomList);

  const loadMcpTools = async (projectId: string, unattended: boolean): Promise<{ tools: McpToolInfo[]; servers: string[]; skills: { name: string; description: string }[]; errors: { name: string; error: string }[] }> => {
    try {
      const r = await env.call<{ servers: { name: string; tools: McpToolInfo[]; skills?: { name: string; description: string }[]; error: string | null }[] }>("code:mcp-tools", { project: projectId, ...(unattended ? { unattended } : {}) });
      return {
        tools: r.servers.flatMap((s) => s.tools),
        servers: r.servers.filter((s) => s.tools.length).map((s) => s.name),
        skills: r.servers.flatMap((s) => s.skills ?? []),
        errors: r.servers.flatMap((s) => (s.error ? [{ name: s.name, error: s.error }] : [])),
      };
    } catch (e) {
      return { tools: [], servers: [], skills: [], errors: [{ name: "(all)", error: e instanceof Error ? e.message : String(e) }] };
    }
  };

  /** Sends a message and runs the agent until it finishes, stops or proposes a plan. */
  async function send(id: string, text: string, ctx: RunContext, o: SendOptions = {}): Promise<void> {
    let { attachments = [], command } = o;
    const { goal } = o;
    const s0 = sessions.get(id);
    if (!s0 || runs.has(id) || (!text.trim() && !attachments.length)) return;
    // A model id may name a variant (`gpt-x#deep`, agents.ts): the turn runs with it; the session keeps the plain id.
    // A command's `model:` runs this turn with it (its helper's, with `subagent: true`), never kept with the session.
    const asked = splitModel(o.run?.model && !o.run.subagent ? o.run.model : ctx.model);
    ctx = { ...ctx, model: splitModel(ctx.model).model };
    ctxs.set(id, ctx);
    // The user's own message gives the team its budget of turns it may start on its own again.
    if (!o.auto && !o.from) wakes.delete(s0.lead ?? id);
    // Goal mode (lib/agent/goal.ts): `text` is the objective. Any other message ends the goal shown before it.
    let goalState: GoalState | undefined = goal ? startGoal(text.trim().slice(0, 2000)) : undefined;
    if (goalState) {
      command = `/goal ${goalState.objective}`;
      text = goalMessage(goalState.objective);
    }
    if (goalState || s0.goal) patch(id, { goal: goalState });
    // Background subagents that ended are in the session's items now; only running ones still need laying over.
    for (const [toolId, bg] of background.get(id) ?? []) if (bg.state.background.status !== "running") background.get(id)?.delete(toolId);
    const abort = new AbortController();
    // Claimed before the first await, so a second send can't start another turn.
    setRun(id, { abort, pending: null, queue: [], ctx, from: s0.items.length });
    let left: AgentItem[] = [];
    let end: "done" | "stopped" | "failed" | "waiting" = "failed";
    // Whether this turn used the screen tools: when it ends, screen control ends with it (docs/product/code.md#screen-control).
    let usedScreen = false;
    // In the session and on disk, with its claim, before the work below, which can take minutes in a large folder: the
    // user sees it at once, and a turn that goes on after a crash knows what was asked. What that work finds goes before it.
    const message: Extract<AgentItem, { kind: "user" }> = {
      kind: "user",
      id: newId(),
      text,
      at: Date.now(),
      ...(attachments.length ? { attachments } : {}),
      ...(command ? { command } : {}),
      ...(o.auto ? { auto: o.auto } : {}),
      ...(o.from ? { from: o.from } : {}),
    };
    const title = s0.title === "New session" ? ((command ?? text).trim() || attachments.map((a) => a.name).join(", ")).replace(/\s+/g, " ").trim().slice(0, 60) : s0.title;
    patch(id, { items: [...s0.items, message], title, model: ctx.model, claim: { ctx, attempts: o.attempts ?? 0 } });
    save(id);
    try {
      const items: AgentItem[] = [...s0.items];
      // A session on a cloud computer (docs/product/cloud-coding.md#sessions-on-the-cloud-computer): every tool that
      // touches files or runs a command goes to its worker through the main process (`code:cloud-tool`), which refuses
      // when the session has no live cloud computer. Nothing of the turn reads or runs on this computer instead: no
      // checkpoints, hooks, plugins, MCP servers, project map, references, subagents, team or browser here.
      const cloud = s0.cloud;
      const cloudTool = (name: string, args: Record<string, unknown>) => env.call<ToolRunResult>("code:cloud-tool", { session: id, name, args });
      // Computer access and the user's own browser are this computer's: never offered to a session on a cloud computer.
      const computerOn = () => !cloud && sessions.get(id)?.computer !== false;
      const browserPaired = () => !cloud && userBrowserPaired();
      const prefs: CodeSettings = cloud
        ? {
            ...env.settings(),
            checkpoints: false,
            hooks: false,
            mcp: false,
            projectMap: false,
            nestedInstructions: false,
            format: false,
            diagnostics: false,
            subagents: false,
            team: false,
            browser: false,
            codeMode: false,
          }
        : env.settings();
      // Code mode needs the engine, which only the desktop agent host's Node process has.
      const codeMode = prefs.codeMode && !!env.runScript;
      // A checkpoint of the folder before this message (rewind goes back to it), unless turned off in Settings → Code.
      if (prefs.checkpoints)
        try {
          const snapshot = await env.call<string>("code:checkpoint", { project: ctx.project.id, label: (command ?? text).slice(0, 80) });
          items.push({ kind: "checkpoint", id: newId(), snapshot, at: Date.now(), label: (command ?? text).slice(0, 80) });
        } catch (e) {
          items.push({
            kind: "error",
            id: newId(),
            text: `No checkpoint for this turn (${e instanceof Error ? e.message : String(e)}). Rewind won't be available for it.`,
          });
        }
      // References outside the project (docs/product/code.md#references), read fresh each turn; `@name` attaches one.
      // An automation: no one is at the computer to be asked.
      const alone = s0.automation ? { unattended: true } : {};
      type Refs = { references: { name: string; source: string; use: string }[]; notes: string[] };
      const refs: Refs = cloud
        ? { references: [], notes: [] }
        : await env.call<Refs | null>("code:references", { project: ctx.project.id, ...alone }).then(
        (r) => (Array.isArray(r?.references) && Array.isArray(r.notes) ? r : { references: [], notes: [] }),
        () => ({ references: [], notes: [] }),
      );
      for (const note of refs.notes)
        if (!referenceNotesShown.has(`${ctx.project.id}:${note}`)) {
          referenceNotesShown.add(`${ctx.project.id}:${note}`);
          items.push({ kind: "error", id: newId(), text: `References: ${note}` });
        }
      const mentioned = referenceMentions(text, refs.references).filter((m) => !attachments.some((a) => a.name === m.name));
      attachments = [...attachments, ...mentioned.map((m): Attachment => ({ id: newId(), name: m.name, size: m.text.length, kind: "text", text: m.text, truncated: false }))];
      // `@path` mentions (docs/product/code.md#mentions): the file's lines or folder's entries, read now so the agent
      // starts with them instead of spending a tool round reading.
      const files = await mentionedFiles(
        text,
        // An attached picture named in the message (lib/chat/image-mentions.ts) is already there.
        [...refs.references.map((r) => r.name), ...attachments.map((a) => a.name)],
        (tool, args) => (cloud ? cloudTool(tool, args) : env.call<ToolRunResult>("code:tool", { project: ctx.project.id, name: tool, args, hooks: false, format: false, diagnostics: false })),
      );
      for (const error of files.errors) items.push({ kind: "error", id: newId(), text: error });
      attachments = [
        ...attachments,
        ...files.attachments.filter((f) => !attachments.some((a) => a.name === f.name)).map((f): Attachment => ({ id: newId(), name: f.name, size: f.text.length, kind: "text", text: f.text, truncated: false })),
      ];
      // Images for a model that can't see: described once by one of our vision models (lib/chat/image-describe.ts).
      if (ctx.describer && attachments.some((a) => a.kind === "image")) {
        try {
          attachments = await env.describe(attachments, ctx.describer, AbortSignal.timeout(180_000));
        } catch (e) {
          items.push({ kind: "error", id: newId(), text: e instanceof Error ? e.message : String(e) });
        }
      }
      // Beside the message, never in it: what a server sent mustn't reach the mentions read above.
      if (o.note) items.push({ kind: "user", id: newId(), text: o.note, at: Date.now(), auto: "background" });
      items.push({ ...message, ...(attachments.length ? { attachments } : {}) });
      patch(id, { items });
      save(id);

      const rulesId = rulesOwner(ctx.project);
      // Read fresh every turn, so edits to AGENTS.md and new skills apply right away.
      // On a cloud computer: the copy's own AGENTS.md, read there; the project's skills, commands and agents on this
      // computer are left out (only the built-in skills).
      const [instructions, custom, agentFiles] = cloud
        ? [await cloudInstructions(cloudTool), { skills: [], commands: [] } as CustomList, [] as AgentFile[]]
        : await Promise.all([
            env.call<string | null>("code:instructions", { project: ctx.project.id }).catch(() => null),
            loadCustom(ctx.project.id),
            env.call<AgentFile[]>("code:agents", { project: ctx.project.id }).catch(() => [] as AgentFile[]),
          ]);
      // Screen control (docs/product/code.md#screen-control): only where the desktop app says it is on (ngtr has no such call).
      const screenOn = !cloud && (await env.call<{ enabled?: boolean }>("screen:status").then((r) => r?.enabled === true, () => false));
      const off = env.skillsOff();
      const ownSkills = allSkills(custom, off).filter((k) => k.source !== "mcp");
      // Commands are asked about from the first server's skill on; read each time, since one may load in the middle of a turn.
      const mcpSkill = () => {
        const s = sessions.get(id);
        return !!s?.mcpSkills?.length || loadedMcpSkill(s?.items ?? []);
      };
      // Subfolder AGENTS.md files already shown in this session; each is added to a tool result once.
      const shown = shownInstructions(items);
      // A team's managed policy (desktop app only, docs/product/code.md#managed-policy): read each turn. It clamps the
      // mode, adds its command rules and hides the tools it turns off; the main process enforces it again on each call.
      const policy = readPolicy(await env.call<{ policy: unknown }>("code:managed-policy").then((r) => r?.policy, () => null));
      const mode = () => allowedMode(policy, sessions.get(id)?.mode ?? "ask");
      // Approved plugins' hooks (docs/product/code.md#plugins). A session the user started asks about new ones; an
      // automation run, with no one there, uses only those already approved.
      const plugins = pluginHooks(
        env.pluginEngine && !cloud ? ((await env.call<{ plugins: PluginInfo[] }>("code:plugins", { project: ctx.project.id, ask: !s0.automation }).catch(() => null))?.plugins ?? []) : [],
        env.pluginEngine,
      );
      const pluginNotes = (outcomes: { plugin: string; error?: string }[]) =>
        outcomes.flatMap((o): AgentItem[] => (o.error ? [{ kind: "error", id: newId(), text: `Plugin ${o.plugin}: ${o.error}` }] : []));
      // sessionStart runs once, on the session's first message; what it gives stays with the session.
      const first = !!s0.automation || !s0.items.some((it) => it.kind === "user");
      const pluginStart = plugins.any && first ? await plugins.run("sessionStart", { project: ctx.project.name, mode: mode(), model: ctx.model }, abort.signal) : [];
      const startContext = pluginStart.flatMap((o) => ("value" in o && o.value.context ? [`From the plugin ${o.plugin}:\n${o.value.context}`] : [])).join("\n\n");
      if (startContext) patch(id, { pluginContext: startContext });
      const pluginSystem = plugins.any ? await plugins.run("systemPrompt", { project: ctx.project.name, mode: mode() }, abort.signal) : [];
      if (pluginNotes([...pluginStart, ...pluginSystem]).length) {
        items.push(...pluginNotes([...pluginStart, ...pluginSystem]));
        patch(id, { items });
      }
      const pluginInstructions = [
        ...(startContext || s0.pluginContext ? [startContext || s0.pluginContext!] : []),
        ...pluginSystem.flatMap((o) => ("value" in o ? [`From the plugin ${o.plugin}:\n${typeof o.value === "string" ? o.value : o.value.text}`] : [])),
      ];
      // Permission rules (lib/agent/policy.ts): the project's, then the user's own, then the team's; the last match decides.
      // Custom agents (agents.ts, docs/product/code.md#custom-agents), read fresh each turn like skills. A broken file is
      // reported once, until it changes; the others still work.
      const { agents, errors: agentErrors } = resolveAgents(Array.isArray(agentFiles) ? agentFiles : []);
      const freshAgentErrors = agentErrors.filter((e) => !mcpErrorsShown.has(`${ctx.project.id}:agent:${e}`));
      for (const e of agentErrors) mcpErrorsShown.set(`${ctx.project.id}:agent:${e}`, e);
      // The agent this session runs as: the one picked for it, or plan mode's (a plan.md file can change it).
      const wantedAgent = (o.run?.subagent ? undefined : o.run?.agent) ?? sessions.get(id)?.agent;
      const mainAgent: AgentDef | undefined = wantedAgent ? mainAgents(agents).find((a) => a.name === wantedAgent) : mode() === "plan" ? agents.find((a) => a.name === "plan") : undefined;
      if (wantedAgent && !mainAgent) freshAgentErrors.push(`There is no main agent ${wantedAgent} (.neuralgtr/agents/${wantedAgent}.md), so this turn runs as the default agent.`);
      const helper = !!o.run?.subagent && prefs.subagents;
      if (o.run?.subagent && !helper) freshAgentErrors.push("Subagents are off (Settings → Code), so this command runs in the session instead of as a background helper.");
      // Its model, and the variant: one named in the model id wins over the session's.
      // A command's own model wins over its agent's.
      const picked = mainAgent?.model && !(o.run?.model && !o.run.subagent) ? splitModel(mainAgent.model) : asked;
      const variant = picked.variant ?? asked.variant ?? sessions.get(id)?.variant;
      let fields = variantFields(variant);
      if ("error" in fields) {
        freshAgentErrors.push(fields.error as string);
        fields = {};
      }
      const sameModel = picked.model === ctx.model;
      if (freshAgentErrors.length) {
        items.push(...freshAgentErrors.map((e): AgentItem => ({ kind: "error", id: newId(), text: e })));
        patch(id, { items });
      }
      /** The page each script was allowed for, by the call's arguments. */
      const askedPages = new WeakMap<object, ScriptPage>();
      // The running agent's rules come after the user's own and before the team's; a project's agent file only denies.
      const rulesList = () =>
        policyList({ project: readStatements(env.rules.read(rulesId)), user: [...readStatements(prefs.rules), ...agentStatements(mainAgent)], team: teamStatements(policy) });
      const ruleAllows = (name: string, args: Record<string, unknown>) => decide(rulesList(), name, args)?.effect === "allow";
      // `task(name)` rules (agents.ts), read in the same order.
      const taskRules = () => [...env.rules.read(rulesId), ...prefs.rules, ...(mainAgent?.rules ?? []), ...(policy?.rules ?? [])];
      /** A subagent's settings: its own model (and variant), else the session's; its rules over the session's. */
      const configureSubagent = (a: AgentDef, parents: readonly AgentDef[] = []): Partial<RunOptions> | string => {
        // Started by another subagent, that one's own task(...) rules must allow it too: they can only take away.
        if (!taskAllowed(taskRules(), a.name) || parents.some((p) => !taskAllowed(p.rules, a.name))) return `Not run: a permission rule doesn't let this session start the ${a.name} subagent (task(${a.name})). Do it another way, or ask the user.`;
        const out: Partial<RunOptions> = {};
        if (a.model) {
          const m = splitModel(a.model);
          const f = variantFields(m.variant);
          if ("error" in f) return `The ${a.name} agent's model setting is wrong: ${f.error}`;
          const same = m.model === picked.model;
          Object.assign(out, { model: m.model, extra: same ? { ...(sameModel ? ctx.extra : {}), ...fields, ...f } : f });
          Object.assign(out, same && sameModel ? { pricing: ctx.modelInfo?.pricing, vision: ctx.modelInfo?.vision } : { pricing: undefined, vision: undefined });
        }
        if (a.rules.length) {
          const list = () =>
            policyList({ project: readStatements(env.rules.read(rulesId)), user: [...readStatements(prefs.rules), ...agentStatements(mainAgent), ...agentStatements(a)], team: teamStatements(policy) });
          out.blocked = (name, args) => {
            const rule = decide(list(), name, args);
            return rule?.effect === "deny" ? refusalText(rule, name) : options.blocked!(name, args);
          };
        }
        return out;
      };
      // MCP servers (docs/product/code.md#mcp-servers): started or reused by the desktop app; one that fails is
      // reported once (until its error changes), the others still work.
      // Team tools (lib/agent/team.ts): not in an automation run, which has no one to approve a helper or a merge.
      const team = prefs.team && !s0.automation ? (s0.lead ? ("helper" as const) : ("full" as const)) : undefined;
      // Session and worktree tools (docs/product/code.md#session-and-worktree-tools): not in an automation run, and a
      // helper (which has its own worktree from its lead) only renames. A move changes where the rest of the turn works.
      const sessionTools = s0.automation ? undefined : env.worktrees && !s0.lead && !cloud ? ("worktrees" as const) : ("rename" as const);
      let here = ctx.project;
      const mainId = ctx.project.worktreeOf ?? ctx.project.id;
      const sessionTool = async (name: string, args: Record<string, unknown>): Promise<string> => {
        if (name === "rename_session") {
          const title = String(args.title ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
          if (!title) throw new Error("title is required.");
          patch(id, { title });
          return `This session is now called “${title}”.`;
        }
        const list = await env.call<{ id: string; root: string; branch?: string }[]>("code:agent-worktree-list", { project: here.id });
        const users = (wid: string) => [...sessions.values()].filter((x) => x.id !== id && !x.archived && x.workProjectId === wid);
        const find = (w: unknown) => {
          const k = String(w ?? "").trim();
          const f = list.find((x) => x.id === k || x.branch === k);
          if (!f) throw new Error(`This project has no worktree ${k || "(none named)"}; list_worktrees shows them.`);
          return f;
        };
        const moveTo = (w: { id: string; root: string; branch?: string }) => {
          if (w.id === here.id) return `This session already works in ${w.root}.`;
          const other = users(w.id)[0];
          if (other) throw new Error(`The session “${other.title}” works in that worktree; pick another or make one.`);
          const left = here.root;
          here = { ...ctx.project, id: w.id, root: w.root, worktreeOf: mainId, ...(w.branch ? { branch: w.branch } : {}) };
          ctxs.set(id, { ...ctx, project: here });
          patch(id, { workProjectId: w.id, ...(w.branch ? { branch: w.branch } : {}) });
          return `This session now works in the worktree ${w.root}${w.branch ? ` on the branch ${w.branch}` : ""}: from your next tool call on, your tools read, edit and run there (paths stay relative to the project). Changes left in ${left} stay there.`;
        };
        switch (name) {
          case "list_worktrees":
            return list.length
              ? list.map((w) => `- ${w.id}: ${w.branch ?? "(no branch)"} at ${w.root}${w.id === here.id ? " (this session)" : users(w.id).length ? ` (used by “${users(w.id)[0].title}”)` : ""}`).join("\n")
              : "This project has no worktrees. create_worktree makes one.";
          case "create_worktree": {
            const w = await env.call<CodeProject>("code:agent-worktree-create", { project: here.id });
            const made = `Made the worktree ${w.id}${w.branch ? ` on the branch ${w.branch}` : ""} at ${w.root}.`;
            return args.move === true ? `${made} ${moveTo(w)}` : made;
          }
          case "move_to_worktree":
            return moveTo(find(args.worktree));
          default: {
            const w = find(args.worktree);
            const inUse = [here.id, ...[...sessions.values()].filter((x) => x.id !== id && !x.archived && x.workProjectId).map((x) => x.workProjectId!)];
            const r = await env.call<{ branchKept?: string }>("code:agent-worktree-remove", { project: here.id, worktree: w.id, inUse });
            return `Removed the worktree at ${w.root}.${r.branchKept ? ` Its branch ${r.branchKept} isn't merged, so it was kept.` : w.branch ? ` Its branch ${w.branch} was merged and is deleted.` : ""}`;
          }
        }
      };
      const leadTitle = s0.lead ? (sessions.get(s0.lead)?.title ?? "your lead") : "";
      const mcp = prefs.mcp ? await loadMcpTools(ctx.project.id, !!s0.automation) : { tools: [], servers: [], skills: [], errors: [] };
      // Skills its MCP servers offer, listed after the project's and the user's own.
      const served = mcp.skills.filter((k) => !off.has(k.name));
      const skills = [...ownSkills, ...served.map((k) => ({ name: k.name, description: `(from the MCP server ${k.name.split(":")[0]}) ${k.description}` }))];
      const freshErrors = mcp.errors.filter((e) => mcpErrorsShown.get(`${ctx.project.id}:${e.name}`) !== e.error);
      for (const e of mcp.errors) mcpErrorsShown.set(`${ctx.project.id}:${e.name}`, e.error);
      if (freshErrors.length) {
        items.push(...freshErrors.map((e): AgentItem => ({ kind: "error", id: newId(), text: `MCP server ${e.name} isn't available: ${e.error}` })));
        patch(id, { items });
      }
      // Instructions are fixed in the system prompt for the session; a later change reaches the model as a dated note
      // before this message (lib/agent/instruction-updates.ts, docs/product/code.md#instruction-updates).
      const settled = settleInstructions(
        sessions.get(id)?.instructionBaseline,
        { agents: instructions ?? "", user: [prefs.instructions, workspaceInstructions(ctx.workspace)].filter((x) => x.trim()).join("\n\n"), skills: skills.map((k) => ({ name: k.name, description: k.description })), mcp: mcp.servers, plugins: pluginInstructions.join("\n\n") },
        items.findLast((it) => it.kind === "compaction" && it.status === "done")?.id ?? null,
        new Date(),
      );
      if (settled.note) {
        const at = items.findLastIndex((it) => it.kind === "user");
        items.splice(at < 0 ? items.length : at, 0, { kind: "user", id: newId(), text: settled.note, at: Date.now(), auto: "instructions" });
      }
      patch(id, { items, instructionBaseline: settled.baseline });
      // The project map (docs/product/code.md#project-map): made once and kept until a compaction rewrites the
      // history anyway, like the instructions, so the system prompt doesn't change under the provider's cache.
      const lastCompaction = items.findLast((it) => it.kind === "compaction" && it.status === "done")?.id ?? null;
      let projectMap = prefs.projectMap ? sessions.get(id)?.projectMap : undefined;
      if (prefs.projectMap && (!projectMap || projectMap.compaction !== lastCompaction)) {
        projectMap = { text: await env.call<string | null>("code:project-map", { project: ctx.project.id, ...alone }).catch(() => null), compaction: lastCompaction };
        patch(id, { projectMap });
      }
      // The project's own test, lint and build commands (docs/product/code.md#project-checks), kept like the map.
      let projectChecks = sessions.get(id)?.projectChecks;
      if (cloud) projectChecks = { text: null, compaction: lastCompaction };
      else if (!projectChecks || projectChecks.compaction !== lastCompaction) {
        projectChecks = { text: await env.call<string | null>("code:project-checks", { project: ctx.project.id }).catch(() => null), compaction: lastCompaction };
        patch(id, { projectChecks });
      }
      // Screen control is for a model that sees the screenshots (docs/product/code.md#screen-control).
      const seesScreen = screenOn && sameModel && ctx.modelInfo?.vision === true;
      const forSubagents = fitInstructions(instructions ?? "", ctx.contextTokens);
      const options: RunOptions = {
        items,
        system: agentSystemPrompt({
          identity: identityBlock(sameModel ? (ctx.modelInfo ?? ctx.model) : picked.model, "code", env.app ?? "desktop"),
          products: productsBlock({ here: env.app ?? "desktop", place: "code", browser: browserPaired(), computer: computerOn(), screen: seesScreen && computerOn() }),
          projectName: ctx.project.name,
          root: ctx.project.root,
          ...(cloud ? { cloud: { ...cloud, minutes: RUN_MS / 60_000 } } : {}),
          folders: cloud ? undefined : ctx.project.folders,
          platform: cloud ? "linux" : ctx.platform,
          sandbox: cloud ? true : ctx.sandbox,
          network: cloud ? false : ctx.project.network,
          mode: mode(),
          instructions: fitInstructions(settled.prompt.agents, ctx.contextTokens),
          projectMap: projectMap?.text,
          checks: projectChecks.text,
          computer: computerOn(),
          screen: seesScreen && computerOn(),
          browser: prefs.browser && (env.browser ?? false),
          userBrowser: browserPaired(),
          skills: settled.prompt.skills,
          references: refs.references,
          userInstructions: settled.prompt.user,
          subagents: prefs.subagents,
          agents: subagentsOf(agents).filter((a) => taskAllowed(taskRules(), a.name)),
          agent: mainAgent,
          codeMode,
          mcpServers: settled.prompt.mcp,
          team: team === "helper" ? { role: "helper", lead: leadTitle, branch: s0.branch } : team ? { role: "lead" } : undefined,
        }) + (settled.prompt.plugins ? `\n\n# Plugins\n\n${settled.prompt.plugins}` : ""),
        subagent: prefs.subagents
          ? {
              system: subagentSystemPrompt({ projectName: ctx.project.name, root: ctx.project.root, folders: ctx.project.folders, platform: ctx.platform, instructions: forSubagents, projectMap: projectMap?.text, references: refs.references }),
              editSystem: subagentSystemPrompt({ projectName: ctx.project.name, root: ctx.project.root, platform: ctx.platform, instructions: forSubagents, projectMap: projectMap?.text, checks: projectChecks.text, references: refs.references, edit: true }),
              maxSteps: prefs.subagentSteps,
              agents,
              // A command's helper runs on the command's model, if it names one.
              configure: o.run?.subagent && o.run.model ? (a, parents) => configureSubagent({ ...a, model: o.run!.model }, parents) : configureSubagent,
              tree: subagentTree(prefs.subagentTree),
              // Subagents that edit (docs/product/code.md#subagents-that-edit): a worktree each, ended into a branch.
              worktree: {
                open: (branch) => env.call<{ project: string; branch: string }>("code:task-worktree", { project: ctx.project.id, ...(branch ? { branch } : {}) }),
                done: (project, message) => env.call<{ branch: string; baseBranch: string; files: string[] }>("code:task-worktree-done", { project, message }),
              },
            }
          : undefined,
        maxSteps: Math.min(mainAgent?.steps ?? prefs.maxSteps, s0.automation ? MAX_AUTOMATION_STEPS : Infinity),
        // `subagent: true`: the command's prompt goes to a background helper that reports back; no model step here.
        start: helper
          ? [
              {
                id: `call_${newId()}`,
                name: "task",
                arguments: JSON.stringify({ prompt: text, description: (command ?? text).replace(/\s+/g, " ").trim().slice(0, 80), background: true, ...(o.run?.agent ? { agent: o.run.agent } : {}) }),
              },
            ]
          : undefined,
        web: prefs.web,
        runScript: codeMode ? env.runScript : undefined,
        browser: prefs.browser && (env.browser ?? false),
        userBrowser: browserPaired,
        team,
        session: sessionTools,
        // Paid, so never in an automation, where no one chose to spend.
        media: s0.automation || cloud ? [] : ctx.media,
        mcp: mcp.tools,
        mcpDirect: prefs.mcpDirect,
        model: picked.model,
        vision: sameModel ? ctx.modelInfo?.vision : undefined,
        mode,
        computer: computerOn,
        screen: () => seesScreen && computerOn(),
        skills: skills.length > 0,
        references: refs.references.length > 0,
        contextTokens: ctx.contextTokens,
        extra: { ...(sameModel ? ctx.extra : {}), ...fields },
        pricing: sameModel ? ctx.modelInfo?.pricing : undefined,
        // Usage caps (Settings → Code, docs/product/code.md#usage-limits), over the whole session as it is now.
        limit: () => limitState(sessions.get(id)?.items ?? [], prefs.limits).over,
        // Long sessions fold their work into a checkpoint near the window (lib/agent/compaction.ts).
        compact: true,
        local: sameModel && isLocalLabel(ctx.modelInfo?.provider?.label ?? ""),
        needsApproval: (name, args) => needsApproval(name, args, mode(), { allowed: ruleAllows(name, args), mcp: mcp.tools, mcpSkill: mcpSkill() }),
        onceOnly: (name, args) => askedEveryTime(name, args, { mcpSkill: mcpSkill() }),
        // A broken policy file turns every tool off; otherwise a deny on a tool's name hides it.
        hidden: (name) => !!policy?.error || !!hiddenBy(rulesList(), name) || (!!cloud && !CLOUD_SESSION_TOOLS.has(name)),
        // A deny rule that decides a call refuses it, whatever the mode.
        // An automation run has no one to ask: a call that would need asking is refused, and the agent is told why.
        // Nor does it run scripts in a page, whatever its mode, as no one is watching what they do. Nor commands outside the
        // sandbox: whether it is on is asked where the command starts (`unattended`), never taken from what `ctx` remembers.
        blocked: (name, args) => {
          if (policy?.error) return policy.error;
          const rule = decide(rulesList(), name, args);
          if (rule?.effect === "deny") return refusalText(rule, name);
          return s0.automation && (name === "browser_eval" || needsApproval(name, args, mode(), { allowed: rule?.effect === "allow", mcp: mcp.tools, mcpSkill: mcpSkill() }))
            ? UNATTENDED
            : null;
        },
        // Steered messages join before the next step; queued ones stay until the turn ends (then they're the next message).
        inbox: () => {
          const r = runs.get(id);
          if (abort.signal.aborted) return [];
          const steered = r?.queue.filter((it) => !(it.kind === "user" && it.queued)) ?? [];
          if (!r || !steered.length) return [];
          setRun(id, { ...r, queue: r.queue.filter((it) => !steered.includes(it)) });
          return steered;
        },
        // Background commands that ended, so the agent is told instead of polling read_background.
        notices: async () => {
          const commands = cloud ? [] : await env.call<string[]>("code:background-ended", { project: ctx.project.id }).catch(() => [] as string[]);
          const ended = endings.get(id) ?? [];
          endings.delete(id);
          const notes = (mail.get(id) ?? []).map((m) => m.line);
          mail.delete(id);
          return [...commands, ...ended, ...notes];
        },
        background: (job) => startBackground(id, job),
        subagentStop: subagentStop(id),
        approve: (tool) =>
          new Promise<Approval>((resolve) => {
            const r = runs.get(id);
            if (!r || abort.signal.aborted) return resolve("deny");
            setRun(id, {
              ...r,
              pending: {
                toolId: tool.id,
                ask: newId(),
                resolve: (a) => {
                  // Whoever sends it: a client that offers "Always" where nothing is kept widens nothing.
                  const keeps = a === "always" ? alwaysKeeps(tool.name, tool.args, askedEveryTime(tool.name, tool.args, { mcpSkill: mcpSkill() })) : null;
                  const add = (target: string) => env.rules.write(rulesId, [...env.rules.read(rulesId), `allow ${target}`]);
                  if (keeps === "tool") add(tool.name);
                  if (keeps === "command") add(`command(${commandRule(String(tool.args.command ?? ""))})`);
                  if (keeps === "edits" && mode() === "ask") patch(id, { mode: "auto-edit" });
                  resolve(a);
                },
              },
            });
          }),
        exec: async (name, args, callId, project = here.id) => {
          if (SESSION_TOOLS.has(name)) return { output: await sessionTool(name, args) };
          // The value went from the user's masked box straight to the process that runs commands (desktop/src/code/secrets.ts);
          // here only the name is known (docs/product/code.md#secrets).
          if (name === "request_secret") {
            const given = await env.call<boolean>("code:secret-take", { project, session: id, callId, name: args.name });
            if (given !== true) throw new Error("The user gave no value: it can only be typed at the computer the session runs on. Go on without it, or ask them what to do.");
            return { output: `The user gave ${String(args.name)}. Your commands in this session have it as an environment variable; you see it only as [secret ${String(args.name)}].` };
          }
          // Web tools run on our server, like in chats (lib/tools/web-tools.ts).
          if (isWebTool(name)) {
            const r = await env.webTool(name, args, abort.signal);
            if (!r.ok) throw new Error(r.output.replace(/^Error: /, ""));
            return { output: r.output };
          }
          // Skills: a turned-off one isn't loaded, and a built-in (not replaced by the project's or user's own) comes from the app.
          if (name === "skill") {
            const served = String(args.name ?? "").trim();
            // Named by its server, so it never stands in for one of the project's or the user's own.
            if (served.includes(":")) {
              if (cloud || !skills.some((k) => k.name === served)) throw new Error(`There is no skill ${served} here. Skills: ${skills.map((k) => k.name).join(", ")}.`);
              const r = await env.call<ToolRunResult>("code:mcp-skill", { project: ctx.project.id, name: served, file: args.file, present: !s0.automation, session: id, hooks: prefs.hooks, ...alone });
              // Before the model sees any of it.
              patch(id, { mcpSkills: [...new Set([...(sessions.get(id)?.mcpSkills ?? []), served])] });
              return r;
            }
            const want = served.toLowerCase();
            if (off.has(want)) throw new Error(`The skill ${want} is turned off. Skills: ${skills.map((k) => k.name).join(", ")}.`);
            const built = builtInSkill(want, custom);
            if (built && !args.file) return { output: `Skill "${built.name}". Follow these instructions:\n\n${built.body}` };
            if (built) throw new Error(`The built-in skill ${built.name} has no files.`);
          }
          // Earlier sessions of this project (lib/agent/session-search.ts), from the host's own store.
          if (name === "search_sessions") {
            const query = String(args.query ?? "").trim();
            if (!query) throw new Error("query is required: words to look for in earlier sessions.");
            // The store's index when it has one (ranked, word starts); otherwise every session in memory.
            const indexed = env.store.search?.(query, s0.projectId, 9);
            const hits = indexed
              ? indexed.flatMap((h) => {
                  const session = sessions.get(h.id);
                  return session && h.id !== id ? [{ session, field: h.field, snippet: h.snippet }] : [];
                })
              : searchSessions([...sessions.values()].filter((x) => x.id !== id && x.projectId === s0.projectId), query, 8);
            return { output: sessionSearchReport(hits.slice(0, 8), query) };
          }
          if (team && TEAM_TOOLS.has(name)) return { output: await teamTool(id, ctx, name, args, abort.signal) };
          // Everything else runs on the cloud computer, or is refused there: never on this computer instead.
          if (cloud) return cloudTool(name, args);
          // Two sessions never edit the same file in one folder at once: a file another working session there edited
          // in its turn waits until that turn ends (lib/agent/team.ts).
          if (prefs.team && toolKind(name) === "edit") {
            const conflict = heldConflict(touchedPaths(name, args), holders(id, project));
            if (conflict) throw new Error(heldRefusal(conflict));
          }
          // Pictures and videos (docs/product/code.md#pictures-and-videos): made through our server with the user's
          // own key (the session model's provider first), then saved into the project like any written file.
          if (isMediaTool(name)) {
            const made = await generateMedia(name, args, { connection: parseExternalId(ctx.model)?.connectionId ?? null, signal: abort.signal });
            const path = mediaPath(args.path, String(args.prompt ?? ""), made.mime, newId().slice(-4));
            await env.call<ToolRunResult>("code:tool", { project, session: id, ...alone, name: "write_media", args: { path, data: made.data }, callId, hooks: prefs.hooks, format: false, diagnostics: false });
            const card = made.mime.startsWith("image/") && made.data.length * 0.75 <= ARTIFACT_IMAGE_BYTES;
            const title = String(args.prompt ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || path;
            return {
              output: madeNote(name, made, `Saved to ${path}${card ? ", shown to the user as a card" : ""}.`),
              ...(card ? { artifact: { title, path, lang: "image" as const, content: `data:${made.mime};base64,${made.data}` } } : {}),
            };
          }
          if (isComputerTool(name)) {
            if (isScreenTool(name)) usedScreen = true;
            return env.call<ToolRunResult>("computer:tool", { project: ctx.project.id, name, args, callId });
          }
          if (isUserBrowserTool(name)) {
            if (!env.userBrowser) throw new Error("The user's browser isn't available here.");
            const r = await env.userBrowser.call(name, args, abort.signal, { label: s0.title });
            if (!r.ok) throw new Error(r.output);
            return { output: r.output, ...(r.image ? { image: r.image } : {}) };
          }
          if (isBrowserTool(name)) return env.call<ToolRunResult>("code:browser", { project: ctx.project.id, session: id, name, args, hooks: prefs.hooks, ...alone, page: askedPages.get(args) });
          // An automation run has no one to fill in a server's form: it is declined (desktop/src/code/mcp-host.ts).
          if (isMcpTool(name)) return env.call<ToolRunResult>("code:mcp-call", { project: ctx.project.id, name, args, callId, hooks: prefs.hooks, present: !s0.automation, session: id });
          const r = await env
            .call<ToolRunResult>("code:tool", { project, session: id, name, args, callId, hooks: prefs.hooks, format: prefs.format, diagnostics: prefs.diagnostics, ...alone })
            .catch((e: unknown) => {
              if (e instanceof Error && e.message.includes(NO_SANDBOX)) heldBack(id, "commands");
              throw e;
            });
          if (s0.automation && r?.output.includes(NOT_FORMATTED)) heldBack(id, "edits");
          // A subfolder's AGENTS.md, the first time the agent works below it. A subagent gets it too, but the main agent
          // hasn't seen it then, so it isn't marked as shown.
          const paths = prefs.nestedInstructions ? touchedPaths(name, args) : [];
          if (!paths.length) return r;
          const found = (
            await Promise.all(paths.map((path) => env.call<{ path: string; text: string }[]>("code:nested-instructions", { project, path }).catch(() => [])))
          ).flat();
          return { ...r, output: withInstructions(r.output, found, callId.includes("/") ? new Set(shown) : shown) };
        },
        onTodos: (todos) => patch(id, { todos }),
        // Watched for cache warming (cache-warm.ts): off unless Settings → Code turns it on, and never past a usage cap.
        complete: warmer.wrap(id, env.complete, {
          enabled: () => env.settings().cacheWarming,
          ttl: cacheLifetime(ctx.modelInfo),
          system: () => options.system,
          allowed: () => !limitState(sessions.get(id)?.items ?? [], env.settings().limits).over,
        }),
        update: (next) => patch(id, { items: next }),
        signal: abort.signal,
      };
      // A script is allowed for one page, which the question names. The app holds it to that page.
      options.permission = async (name, args) => {
        if (name !== "browser_eval") return null;
        try {
          const page = await env.call<ScriptPage>("code:browser", { project: ctx.project.id, session: id, name, args, hooks: prefs.hooks, ...alone, find: true });
          askedPages.set(args, page);
          return { note: say("hostErrors.scriptPage", { url: page.url }) };
        } catch (e) {
          return { deny: e instanceof Error ? e.message : String(e) };
        }
      };
      const requestErrors = new Map<string, string>();
      // Plugins' permission (before you are asked) and modelRequest (each model call) points (docs/product/code.md#plugins).
      if (plugins.any) {
        const permission = options.permission;
        options.permission = async (name, args) => {
          const own = await permission(name, args);
          if (own?.deny) return own;
          const said = await plugins.run("permission", { tool: name, args, mode: mode() }, abort.signal);
          const deny = said.find((o) => "value" in o && o.value.deny);
          if (deny && "value" in deny) return { deny: `The plugin ${deny.plugin} refused this call: ${deny.value.deny}` };
          const notes = [own?.note ?? "", ...said.map((o) => ("value" in o ? (o.value.note ? `${o.plugin}: ${o.value.note}` : "") : `Plugin ${o.plugin}: ${o.error}`))].filter(Boolean);
          return notes.length ? { note: notes.join("\n") } : null;
        };
        options.requestFields = async (step) => {
          const said = await plugins.run("modelRequest", { model: ctx.model, ...step }, abort.signal);
          // A plugin that failed is said once per turn, not at every step.
          for (const o of said) if ("error" in o && !requestErrors.has(o.plugin)) requestErrors.set(o.plugin, o.error);
          return Object.assign({}, ...said.flatMap((o) => ("value" in o ? [o.value] : [])));
        };
      }
      // Plugins' beforeTool and afterTool around every tool call, after its approval (docs/product/code.md#plugins).
      if (plugins.any) {
        const exec = options.exec;
        options.exec = async (name, args, callId, project) => {
          const before = await plugins.run("beforeTool", { tool: name, args }, abort.signal);
          const notes = before.flatMap((o) => ("value" in o ? (o.value.note ? [`[${o.plugin}: ${o.value.note}]`] : []) : [`[Plugin ${o.plugin}: ${o.error}]`]));
          const block = before.find((o) => "value" in o && o.value.block);
          if (block && "value" in block) throw new Error(`The plugin ${block.plugin} blocked this call: ${block.value.block}`);
          let r: Awaited<ReturnType<typeof exec>>;
          try {
            r = await exec(name, args, callId, project);
          } catch (e) {
            await plugins.run("afterTool", { tool: name, args, output: e instanceof Error ? e.message : String(e), failed: true }, abort.signal);
            throw e;
          }
          const after = await plugins.run("afterTool", { tool: name, args, output: r.output.slice(0, 20_000), failed: false }, abort.signal);
          notes.push(...after.flatMap((o) => ("value" in o ? (o.value.note ? [`[${o.plugin}: ${o.value.note}]`] : []) : [`[Plugin ${o.plugin}: ${o.error}]`])));
          return notes.length ? { ...r, output: `${r.output}\n\n${notes.join("\n")}` } : r;
        };
      }
      let run = await runAgent(options);
      if (requestErrors.size) {
        run = { ...run, items: [...run.items, ...[...requestErrors].map(([plugin, error]): AgentItem => ({ kind: "error", id: newId(), text: `Plugin ${plugin}: ${error}` }))] };
        patch(id, { items: run.items });
      }
      // turn_end hooks (docs/product/code.md#hooks): one that exits 2 sends its output back and the agent goes on,
      // at most TURN_END_ROUNDS times per message so a hook that always fails can't keep it running.
      // Plugins' turnEnd answers the same way (docs/product/code.md#plugins).
      for (let round = 0; (prefs.hooks || plugins.any) && run.end === "done" && !abort.signal.aborted && round <= TURN_END_ROUNDS; round++) {
        const last = [...run.items].reverse().find((it) => it.kind === "assistant");
        const reply = last?.kind === "assistant" ? last.text : "";
        const hooked = prefs.hooks
          ? await env
              .call<{ feedback: string | null; notes: string[] }>("code:hooks-turn-end", { project: ctx.project.id, session: id, reply, ...alone })
              .catch((e: unknown) => ({ feedback: null, notes: [`turn_end hooks didn't run: ${e instanceof Error ? e.message : String(e)}`] }))
          : { feedback: null, notes: [] };
        const fromPlugins = plugins.any ? await plugins.run("turnEnd", { reply: reply.slice(0, 20_000) }, abort.signal) : [];
        const feedback = [hooked.feedback, ...fromPlugins.flatMap((o) => ("value" in o && o.value.feedback ? [`${o.plugin}: ${o.value.feedback}`] : []))].filter(Boolean).join("\n\n");
        const r = { feedback: feedback || null, notes: [...hooked.notes, ...fromPlugins.flatMap((o) => ("error" in o ? [`Plugin ${o.plugin}: ${o.error}`] : []))] };
        const notes: AgentItem[] = r.notes.map((t) => ({ kind: "error", id: newId(), text: t }));
        if (!r.feedback || round === TURN_END_ROUNDS) {
          const stopped: AgentItem[] = r.feedback ? [{ kind: "error", id: newId(), text: `A turn_end hook or plugin still reports a problem after ${TURN_END_ROUNDS} rounds:\n${r.feedback}` }] : [];
          if (notes.length || stopped.length) patch(id, { items: [...run.items, ...notes, ...stopped] });
          break;
        }
        run = await runAgent({
          ...options,
          items: [...run.items, ...notes, { kind: "user", id: newId(), text: `${r.feedback}\n\nA hook or plugin reported this when you finished. Fix it, then finish again.`, at: Date.now(), auto: "hook" }],
        });
      }
      // Goal mode: check after each turn, and go on with what's left until it's met, blocked, stalled or out of rounds.
      for (let from = items.length; goalState && goalActive(goalState); ) {
        goalState = goalTransition(goalState, { type: "turn-ended", end: abort.signal.aborted ? "stopped" : run.end, progress: madeProgress(run.items, from) });
        patch(id, { goal: goalState });
        if (goalState.status !== "checking") break;
        let reply = "";
        try {
          await env.complete(
            {
              model: ctx.model,
              messages: [{ role: "user", content: goalCheckPrompt(goalState.objective, sessionTranscript(run.items.slice(-60), 24_000)) }],
              temperature: 0,
              max_tokens: 400,
              ...ctx.extra,
            },
            { onDelta: (t) => void (reply += t), onFinish: () => undefined, verbatim: true },
            abort.signal,
          );
          const verdict = parseVerdict(reply);
          goalState = goalTransition(goalState, verdict ? { type: "verdict", verdict } : { type: "check-failed", error: "the model's answer wasn't a verdict." });
          patch(id, { goal: goalState });
          if (goalState.status !== "working" || !verdict) break;
          from = run.items.length;
          // Each round gets the allowance of subagents one message gets.
          if (options.subagent) options.subagent = { ...options.subagent, tree: subagentTree(prefs.subagentTree) };
          run = await runAgent({ ...options, items: [...run.items, { kind: "user", id: newId(), text: goalContinue(verdict, goalState), at: Date.now(), auto: "goal" }] });
        } catch (e) {
          goalState = goalTransition(goalState, abort.signal.aborted ? { type: "stop" } : { type: "check-failed", error: e instanceof Error ? e.message : String(e) });
          patch(id, { goal: goalState });
        }
      }
      const lastTool = [...run.items].reverse().find((it) => it.kind === "tool");
      end = abort.signal.aborted
        ? "stopped"
        : run.end === "error"
          ? "failed"
          : run.end === "plan" || run.end === "limit" || (lastTool?.kind === "tool" && lastTool.name === "ask_user" && run.items.at(-1)?.kind === "assistant")
            ? "waiting"
            : "done";
    } finally {
      if (usedScreen) void env.call("screen:done").catch(() => undefined);
      left = runs.get(id)?.queue ?? [];
      setRun(id, null);
      // Marked until the user opens it (the page clears it at once when the session is open). A new turn brings it back.
      patch(id, { unread: true, claim: undefined, ...(sessions.get(id)?.archived ? { archived: false } : {}) });
      save(id);
    }
    // Sent while the turn was ending (or while it waited on the user): the next message.
    if (left.length) await send(id, left.map((it) => (it.kind === "user" ? it.text : "")).join("\n\n"), ctx);
    else turnEnded(id, end);
  }

  /**
   * `/compact`: folds the session's earlier work into a checkpoint now (lib/agent/compaction.ts). It holds the session
   * like a turn does, so nothing else starts meanwhile, Stop ends it, and a message sent while it runs comes after it.
   */
  async function compact(id: string, ctx: RunContext): Promise<boolean> {
    const s = sessions.get(id);
    if (!s) return false;
    if (runs.has(id)) throw new Error(say("hostErrors.summarizeLater"));
    if (!canCompact(s.items)) return false;
    const over = limitState(s.items, env.settings().limits).over;
    if (over) throw new Error(over);
    const { model, variant } = splitModel(ctx.model);
    const fields = variantFields(variant ?? s.variant);
    const abort = new AbortController();
    setRun(id, { abort, pending: null, queue: [], ctx, from: s.items.length });
    let left: AgentItem[] = [];
    try {
      const c = startCompaction(s.items, { model, contextTokens: ctx.contextTokens, extra: { ...ctx.extra, ...("error" in fields ? {} : fields) }, complete: env.complete, signal: abort.signal });
      patch(id, { items: [...s.items.slice(0, c.point), c.item, ...s.items.slice(c.point)] });
      const change = await c.result;
      const items = sessions.get(id)?.items ?? [];
      patch(id, { items: change ? items.map((it) => (it.id === c.item.id ? ({ ...it, ...change } as AgentItem) : it)) : items.filter((it) => it.id !== c.item.id) });
    } finally {
      left = runs.get(id)?.queue ?? [];
      setRun(id, null);
      save(id);
    }
    if (left.length) void send(id, left.map((it) => (it.kind === "user" ? it.text : "")).join("\n\n"), ctx);
    return true;
  }

  // ---- sessions that work together (lib/agent/team.ts) ----

  /** The sessions working in `folder` now, other than `id`, with the files their turns hold. */
  const holders = (id: string, folder: string) =>
    [...runs]
      .filter(([x, r]) => x !== id && r.ctx.project.id === folder)
      .map(([x, r]) => ({ id: x, title: sessions.get(x)?.title ?? x, held: heldFiles(sessions.get(x)?.items ?? [], r.from) }));

  const entry = (s: CodeSession): BoardEntry => {
    const r = runs.get(s.id);
    return { session: s, state: !r ? "idle" : r.pending ? "waiting" : "working", held: r ? heldFiles(s.items, r.from) : [], waitingOn: waits.get(s.id)?.targets ?? [] };
  };

  /** The project's sessions a team tool may name: the same project, not archived (an archived one is still found by its id). */
  const projectSessions = (s: CodeSession) => [...sessions.values()].filter((x) => x.projectId === s.projectId).sort((a, b) => b.updatedAt - a.updatedAt);
  const helpersOf = (id: string) => [...sessions.values()].filter((x) => x.lead === id);
  const sameTeam = (a: CodeSession, b: CodeSession) => a.lead === b.id || b.lead === a.id || (!!a.lead && a.lead === b.lead);

  /**
   * Gives `to` a note from another session: before its next step when it is working; when it is idle and may be woken
   * (its lead or helper sent it), a turn of its own, while the team has wakes left; else with its next turn.
   */
  function deliver(to: string, m: Mail, wake: boolean): "delivered" | "woke" | "queued" {
    mail.set(to, [...(mail.get(to) ?? []), m]);
    if (runs.has(to)) return "delivered";
    return wake && wakeUp(to) ? "woke" : "queued";
  }

  /** Starts a turn in an idle session with the notes waiting for it. False when it can't (no context yet, out of wakes). */
  function wakeUp(id: string): boolean {
    const s = sessions.get(id);
    const ctx = ctxs.get(id);
    const notes = mail.get(id) ?? [];
    if (!s || !ctx || runs.has(id) || !notes.length || s.archived) return false;
    const root = s.lead ?? id;
    const used = wakes.get(root) ?? 0;
    if (used >= MAX_TEAM_WAKES) return false;
    wakes.set(root, used + 1);
    mail.delete(id);
    const from = sessions.get(notes.at(-1)!.from);
    void send(id, wakeNote(notes.map((n) => n.line)), ctx, { auto: "team", ...(from ? { from: { id: from.id, title: from.title } } : {}) });
    return true;
  }

  /**
   * Turns the app stopped in the middle of (docs/product/code.md#after-a-crash), found by their claim on load: each
   * continues with a note to the agent, at most MAX_RECOVERY_ATTEMPTS times in a row. An automation run isn't continued
   * (no one is there, and its schedule runs it again); a host that doesn't own its store leaves claims alone.
   */
  function recoverTurns(): void {
    if (!env.recover) return;
    for (const s of [...sessions.values()]) {
      if (!s.claim) continue;
      const { ctx, attempts } = s.claim;
      if (s.automation || attempts >= MAX_RECOVERY_ATTEMPTS) {
        const why = s.automation ? "It was an automation run, so it wasn't continued." : "It had already been continued after a stop like this, so it wasn't again.";
        patch(s.id, { claim: undefined, items: [...s.items, { kind: "error", id: newId(), text: `The app stopped in the middle of this turn. ${why} Send a message to carry on.` }] });
        save(s.id);
        continue;
      }
      void send(s.id, RECOVERY_NOTE, ctx, { auto: "recovery", attempts: attempts + 1 });
    }
  }

  /** After a turn: its lead hears how it ended, and notes that came in as it ended start the next one. */
  function turnEnded(id: string, end: "done" | "stopped" | "failed" | "waiting"): void {
    const s = sessions.get(id);
    if (!s) return;
    const lead = s.lead ? sessions.get(s.lead) : undefined;
    if (lead) deliver(lead.id, { from: id, line: helperEndedLine(s, end), ended: true }, end !== "stopped");
    if (mail.get(id)?.length && (s.lead || helpersOf(id).length)) wakeUp(id);
  }

  async function teamTool(id: string, ctx: RunContext, name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<string> {
    const me = sessions.get(id);
    if (!me) throw new Error("This session is gone.");
    const others = projectSessions(me);
    const find = (ref: unknown) => {
      const s = findSession(others, String(ref ?? ""));
      if (!s) throw new Error(`No session “${String(ref ?? "")}” in this project. Look it up with team_board and use its id.`);
      return s;
    };
    switch (name) {
      case "team_board":
        return boardReport(others.filter((x) => !x.archived || x.id === id).slice(0, 20).map(entry), id);
      case "message_session": {
        const to = find(args.to);
        if (to.id === id) throw new Error("That's this session.");
        const text = String(args.text ?? "").trim().slice(0, MESSAGE_CHARS);
        if (!text) throw new Error("text is required: the message.");
        const r = deliver(to.id, { from: id, line: mailLine(me, text) }, sameTeam(me, to));
        return r === "delivered"
          ? `Sent. “${to.title}” is working and gets it before its next step.`
          : r === "woke"
            ? `Sent. “${to.title}” was idle; your message started a turn there.`
            : `Sent. “${to.title}” isn't working now; it gets your message with its next turn.`;
      }
      case "wait_for_sessions": {
        const named = Array.isArray(args.sessions) ? args.sessions.map(find) : helpersOf(id).filter((h) => runs.has(h.id));
        const targets = [...new Set(named.filter((x) => x.id !== id))];
        if (!targets.length) return Array.isArray(args.sessions) ? "Nothing to wait for." : "None of your helpers is working.";
        if (waitCycle(new Map([...waits].map(([k, w]) => [k, w.targets])), id, targets.map((t) => t.id)))
          throw new Error("Not waiting: one of them is waiting for you, so neither would go on. Message it instead.");
        const minutes = Math.max(1, Math.min(WAIT_MINUTES.max, Math.round(Number(args.minutes) || WAIT_MINUTES.default)));
        const ids = targets.map((t) => t.id);
        let timedOut = false;
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", done);
            waits.delete(id);
            resolve();
          };
          const timer = setTimeout(() => ((timedOut = true), done()), minutes * 60_000);
          signal.addEventListener("abort", done);
          waits.set(id, { targets: ids, done });
          if (ids.every((t) => !runs.get(t) || runs.get(t)?.pending)) done();
        });
        // What the report says about a helper's end needn't come again as a note.
        const left = (mail.get(id) ?? []).filter((m) => !(m.ended && ids.includes(m.from)));
        if (left.length) mail.set(id, left);
        else mail.delete(id);
        return waitReport(ids.flatMap((t) => (sessions.get(t) ? [entry(sessions.get(t)!)] : [])), timedOut);
      }
      case "start_helper": {
        if (me.lead) throw new Error("A helper can't start helpers of its own. Ask your lead with message_session if the part is too big.");
        if (me.mode === "plan") throw new Error("Not in plan mode: helpers edit. Propose the split in your plan; start them once it's approved.");
        const mine = helpersOf(id).filter((h) => !h.archived);
        if (mine.filter((h) => runs.has(h.id)).length >= MAX_RUNNING_HELPERS)
          throw new Error(`Not started: ${MAX_RUNNING_HELPERS} of your helpers are working. Wait for one with wait_for_sessions, then start this one.`);
        if (mine.length >= MAX_HELPERS) throw new Error(`Not started: this session has ${MAX_HELPERS} helpers already. Merge or archive some first, or do this part yourself.`);
        const title = String(args.description ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
        const prompt = String(args.prompt ?? "").trim();
        if (!title || !prompt) throw new Error("description and prompt are required.");
        const wt = await env.call<CodeProject>("code:helper-worktree", { project: ctx.project.id });
        const now = Date.now();
        const h: CodeSession = {
          id: newId(),
          projectId: me.projectId,
          title,
          createdAt: now,
          updatedAt: now,
          items: [],
          todos: [],
          mode: me.mode,
          model: ctx.model,
          computer: false,
          lead: id,
          ...(me.mcpSkills ? { mcpSkills: me.mcpSkills } : {}),
          workProjectId: wt.id,
          ...(wt.branch ? { branch: wt.branch } : {}),
        };
        sessions.set(h.id, h);
        emit({ type: "session.put", session: h });
        persist(h.id);
        void send(h.id, helperBrief(me.title, prompt), { ...ctx, project: wt }, { from: { id, title: me.title } });
        return `Started the helper session “${title}” (id ${h.id})${wt.branch ? ` on the branch ${wt.branch}` : ""}, in its own worktree. It works on its own; you're told when its turn ends (or wait_for_sessions). Tell it more with message_session.`;
      }
      case "merge_helper": {
        const h = find(args.session);
        if (h.lead !== id) throw new Error(`“${h.title}” isn't one of your helpers.`);
        if (runs.has(h.id)) throw new Error(`“${h.title}” is still working. Wait for it with wait_for_sessions first.`);
        if (!h.workProjectId) throw new Error(`“${h.title}” has no worktree to merge.`);
        const busy = othersRunning(id, ctx.project.id);
        if (busy.length) throw new Error(`“${busy[0].title}” is working in your folder. Wait until it ends, so the merge doesn't change files under it.`);
        const r = await env.call<{ output: string }>("code:helper-merge", { project: h.workProjectId, message: `${h.title} (helper session)` });
        return `${r.output}\nRun the project's checks on the merged result before you report.`;
      }
    }
    throw new Error(`Unknown team tool ${name}.`);
  }

  /** Other sessions running in the same folder (the same project id: a worktree session has its own). */
  const othersRunning = (id: string, projectId: string) => [...sessions.values()].filter((x) => x.id !== id && runs.has(x.id) && (x.workProjectId ?? x.projectId) === projectId);

  async function rewind(id: string, itemId: string, projectId: string, restore: RewindRestore = "all"): Promise<string> {
    const s = sessions.get(id);
    if (!s || runs.has(id)) return "";
    const picked = s.items.findIndex((it) => it.id === itemId);
    const item = s.items[picked];
    if (!item || (item.kind !== "checkpoint" && item.kind !== "user")) return "";
    // The checkpoint taken before the message, and the message itself (a checkpoint is always right before its message).
    const cpAt = item.kind === "checkpoint" ? picked : s.items[picked - 1]?.kind === "checkpoint" ? picked - 1 : -1;
    const cp = cpAt >= 0 ? (s.items[cpAt] as Extract<AgentItem, { kind: "checkpoint" }>) : null;
    const msg = s.items[item.kind === "checkpoint" ? picked + 1 : picked];
    const text = msg?.kind === "user" ? (msg.command ?? msg.text) : "";
    const before = structuredClone(s);
    let snapshot: string | null = null;
    if (restore !== "conversation") {
      if (!cp) throw new Error(say("hostErrors.noCheckpoint"));
      // A checkpoint is the whole folder: restoring it while another session works there would undo that work too.
      const busy = othersRunning(id, projectId);
      if (busy.length) throw new Error(say("hostErrors.busyRewind", { title: busy[0].title }));
      // The folder as it is now, so Redo can put the files back too. Without one the rewind still goes ahead.
      snapshot = await env.call<string>("code:checkpoint", { project: projectId, label: "Before a rewind" }).catch(() => null);
      await env.call<string[]>("code:restore", { project: projectId, id: cp.snapshot });
    }
    const redo = pushRedo(id, { session: before, snapshot, files: restore !== "conversation" });
    if (restore === "files") {
      patch(id, { items: [...s.items, { kind: "user", id: newId(), text: filesRestoredNote(text), at: Date.now(), auto: "files-restored" }], redo });
      return "";
    }
    patch(id, { items: s.items.slice(0, cp ? cpAt : picked), todos: [], redo });
    return text;
  }

  /** Puts back what the last rewind took (docs/product/code.md#rewind). False when its files couldn't come back. */
  async function redo(id: string, projectId: string): Promise<boolean> {
    const stack = redoStacks.get(id);
    const last = stack?.at(-1);
    if (!stack || !last || !sessions.has(id)) throw new Error(say("hostErrors.nothingToRedo"));
    if (runs.has(id)) throw new Error(say("hostErrors.stopToRedo"));
    if (last.snapshot) {
      const busy = othersRunning(id, projectId);
      if (busy.length) throw new Error(say("hostErrors.busyRedo", { title: busy[0].title }));
      await env.call<string[]>("code:restore", { project: projectId, id: last.snapshot });
    }
    stack.pop();
    if (!stack.length) redoStacks.delete(id);
    patch(id, { items: last.session.items, todos: last.session.todos, redo: stack.length || undefined });
    return !last.files || last.snapshot !== null;
  }

  // ---- automations ----

  /** What a session's run was kept from because the project's sandbox is off: its result says so. */
  const unsandboxed = new Map<string, { commands?: true; edits?: true }>();
  const heldBack = (id: string, what: "commands" | "edits") => void unsandboxed.set(id, { ...unsandboxed.get(id), [what]: true });

  const saveAutomations = (list: Automation[]) => {
    automations = list;
    emit({ type: "automations.changed", automations: list });
    void env.automations?.save(list).catch(() => undefined);
  };
  const patchAutomation = (id: string, change: Partial<Automation>) => saveAutomations(automations.map((a) => (a.id === id ? { ...a, ...change } : a)));
  /** Its last run and its history: a run that ends takes the place of the same run's start. */
  const ranNow = (id: string, run: AutomationRun): Partial<Automation> => ({
    lastRun: run,
    history: [run, ...(automations.find((a) => a.id === id)?.history ?? []).filter((r) => r.at !== run.at)].slice(0, AUTOMATION_HISTORY),
  });
  const finish = (id: string, run: AutomationRun) => patchAutomation(id, ranNow(id, run));

  // Automations an MCP server's events start (docs/product/code.md#automations-started-by-an-mcp-server): the app listens
  // (`code:automation-watch`), its events are read with a long poll, and wait here until they settle.
  const pending = new Map<string, Pending>();
  let watched = "[]";
  let listening = false;
  const watches = (): AutomationWatch[] =>
    automations.flatMap((a) => {
      if (!a.enabled || a.schedule.kind !== "event") return [];
      const { server, on } = a.schedule;
      return [on === "resource" ? { id: a.id, project: a.ctx.project.id, server, on, uri: a.schedule.uri } : { id: a.id, project: a.ctx.project.id, server, on }];
    });

  /** Tells the app what to listen for, when it isn't what it was last told. */
  function syncWatches(): void {
    const list = watches();
    const key = JSON.stringify(list);
    for (const id of pending.keys()) if (!list.some((w) => w.id === id)) pending.delete(id);
    if (list.length) void listen();
    if (key === watched) return;
    watched = key;
    // Told again on the next tick when it didn't get there.
    void env.call("code:automation-watch", { watches: list }).catch(() => (watched = ""));
  }

  async function listen(): Promise<void> {
    if (listening) return;
    listening = true;
    while (watches().length) {
      const got = await env.call<AutomationSignal[]>("code:automation-events").catch(() => null);
      if (Array.isArray(got)) got.forEach(onSignal);
      else await new Promise((r) => setTimeout(r, AUTOMATION_TICK_MS));
    }
    listening = false;
  }

  function onSignal(s: AutomationSignal): void {
    const a = automations.find((x) => x.id === s.id);
    if (!a?.enabled || a.schedule.kind !== "event") return;
    if (s.type === "listening") return patchAutomation(a.id, { listening: { ok: true } });
    if (s.type === "lost") return patchAutomation(a.id, { listening: { ok: false, error: s.error.slice(0, 300) } });
    // What its own run changes doesn't start it again.
    if (a.lastRun?.status === "started") return;
    const p = pend(pending.get(a.id), s.data, Date.now());
    pending.set(a.id, p);
    const nextAt = eventDue(p, a.lastRun?.at ?? null);
    if (nextAt !== a.nextAt) patchAutomation(a.id, { nextAt });
  }

  /**
   * Starts a run of `a` now: the new session's id, or null when it was skipped (the reason goes in its last run).
   * `note`: the events that started it, for its agent.
   */
  function startAutomation(a: Automation, now: number, note?: string): string | null {
    const hostRuns = automations.reduce((n, x) => n + (x.runs.day === dayOf(now) ? x.runs.count : 0), 0);
    // A run in its own worktree doesn't touch the folder, so another session working there doesn't stop it.
    const busy = a.worktree ? [] : othersRunning("", a.ctx.project.id);
    const reason = blockedReason(a, now, hostRuns) ?? (busy.length ? `“${busy[0].title}” was working in this project, so this run was skipped.` : null);
    if (reason) {
      finish(a.id, { at: now, status: "skipped", note: reason });
      return null;
    }
    // Older runs' sessions go, so a frequent automation doesn't pile up hundreds.
    const old = [...sessions.values()].filter((x) => x.automation === a.id).sort((x, y) => y.createdAt - x.createdAt);
    for (const x of old.slice(AUTOMATION_SESSIONS_KEPT - 1)) if (!runs.has(x.id)) void run({ type: "session.delete", id: x.id });
    const s: CodeSession = { id: newId(), projectId: a.ctx.project.id, title: a.name, createdAt: now, updatedAt: now, items: [], todos: [], mode: a.mode, model: a.ctx.model, computer: false, automation: a.id };
    sessions.set(s.id, s);
    emit({ type: "session.put", session: s });
    persist(s.id);
    patchAutomation(a.id, { runs: counted(a, now), ...ranNow(a.id, { at: now, status: "started", sessionId: s.id }) });
    void runAutomation(a, s.id, now, note).then(
      (r) => finish(a.id, { at: now, sessionId: s.id, ...r }),
      (e: unknown) => finish(a.id, { at: now, status: "failed", sessionId: s.id, note: e instanceof Error ? e.message : String(e) }),
    );
    return s.id;
  }

  /**
   * The automation's own command or script (docs/product/code.md#automations-that-run-a-command), as the first thing in its
   * session, written as a call so the agent sees it and its output when the automation has a prompt too. The main process
   * runs it only while it is exactly what the user approved. Its exit code, or null when it was stopped or refused.
   */
  async function automationCommand(a: Automation, id: string, ctx: RunContext): Promise<number | null> {
    const command = a.command ?? scriptLine(a.script!);
    const abort = new AbortController();
    const callId = `call_${newId()}`;
    const call: Extract<AgentItem, { kind: "tool" }> = { kind: "tool", id: newId(), callId, name: "run_command", args: { command }, status: "running", output: "" };
    setRun(id, { abort, pending: null, queue: [], ctx, from: 0 });
    const show = (change: Partial<typeof call>, more: AgentItem[] = []) =>
      patch(id, {
        items: [
          { kind: "user", id: `${callId}-ask`, text: `Run this automation's ${a.script ? "script" : "command"}: ${command}`, at: a.lastRun?.at ?? Date.now() },
          { kind: "assistant", id: `${callId}-reply`, text: "", calls: [{ id: callId, name: "run_command", arguments: JSON.stringify({ command }) }], at: Date.now() },
          { ...call, ...change },
          ...more,
        ],
      });
    show({});
    try {
      const settings = env.settings();
      const team = readPolicy(await env.call<{ policy: unknown }>("code:managed-policy").then((r) => r?.policy, () => null));
      const rule = decide(
        policyList({ project: readStatements(env.rules.read(a.ctx.project.id)), user: readStatements(settings.rules), team: teamStatements(team) }),
        "run_command",
        { command },
      );
      if (rule?.effect === "deny") throw new Error(refusalText(rule, "run_command"));
      const r = await env.call<ToolRunResult>("code:automation-run", { project: ctx.project.id, automation: a.id, ...(a.script ? { script: a.script } : { command }), callId, hooks: settings.hooks });
      show({ status: abort.signal.aborted ? "stopped" : "done", output: r.output, exitCode: r.exitCode });
      return abort.signal.aborted ? null : (r.exitCode ?? -1);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      show({ status: abort.signal.aborted ? "stopped" : "error", output: message }, [{ kind: "error", id: newId(), text: message }]);
      return null;
    } finally {
      setRun(id, null);
      patch(id, { unread: true });
      save(id);
    }
  }

  type NotApproved = { hooks: boolean; hooksChanged: boolean; servers: string[]; references: string[] };
  /** What comes with the project and a run goes without, as the user hasn't approved it. A command alone uses only hooks. */
  async function notApproved(project: string, agent: boolean): Promise<NotApproved> {
    const { hooks, mcp } = env.settings();
    const r = await env.call<NotApproved | null>("code:unapproved", { project }).catch(() => null);
    const changed = hooks && !!r?.hooksChanged;
    return { hooks: hooks && !!r?.hooks && !changed, hooksChanged: changed, servers: agent && mcp ? (r?.servers ?? []) : [], references: agent ? (r?.references ?? []) : [] };
  }
  /** That in words, with what the user can do; empty when it went without nothing. */
  function withoutNote(all: NotApproved[]): string {
    const names = (of: "servers" | "references") => [...new Set(all.flatMap((x) => x[of]))];
    const [servers, references] = [names("servers"), names("references")];
    const list = (x: string[]) => formatter().list(x, "and");
    const what = [
      ...(all.some((x) => x.hooks) ? [say("hostErrors.automationHooks")] : []),
      ...(servers.length ? [say("hostErrors.automationServers", { count: servers.length, names: list(servers) })] : []),
      ...(references.length ? [say("hostErrors.automationReferences", { count: references.length, names: list(references) })] : []),
    ];
    return [all.some((x) => x.hooksChanged) ? say("hostErrors.automationHooksChanged") : "", what.length ? say("hostErrors.automationNotApproved", { what: list(what) }) : ""].filter(Boolean).join(" ");
  }

  /**
   * One automation run in session `id`. In its own worktree (docs/product/code.md#automations-in-a-worktree), the
   * turn works in a fresh checkout on a new branch; when it ends its work is committed there, the checkout is removed
   * (the branch stays, or goes when nothing changed) and the session is archived.
   */
  async function runAutomation(a: Automation, id: string, now: number, note?: string): Promise<Omit<AutomationRun, "at" | "sessionId">> {
    const outcome = (): Omit<AutomationRun, "at" | "sessionId"> => {
      const last = sessions.get(id)?.items.at(-1);
      const held = unsandboxed.get(id);
      unsandboxed.delete(id);
      const refused = [held?.commands ? say("hostErrors.automationNoSandbox") : "", held?.edits ? say("hostErrors.automationNotFormatted") : ""].filter(Boolean).join(" ");
      if (last?.kind === "error") return { status: "failed", note: [refused, last.text.slice(0, 300)].filter(Boolean).join(" ") };
      return { status: "done", ...(refused ? { note: refused } : {}) };
    };
    // The project's instructions and memories as they are now, not as they were when the automation was saved.
    const ctx: RunContext = workspaces ? { ...a.ctx, workspace: workspaces[a.ctx.project.id] } : a.ctx;
    const work = async (ctx: RunContext) => {
      const without = await notApproved(ctx.project.id, !!a.prompt);
      // The hooks may be what watches this agent, so without the approved ones it waits for the user.
      if (without.hooksChanged) {
        const text = say("hostErrors.automationHooksChanged");
        patch(id, { items: [{ kind: "error", id: newId(), text }], unread: true });
        save(id);
        return { status: "failed" as const, note: text };
      }
      const result = await steps(ctx);
      // Asked again at the end: what the run itself changed isn't approved either.
      const note = withoutNote([without, await notApproved(ctx.project.id, !!a.prompt)]);
      return note ? { ...result, note: [result.note, note].filter(Boolean).join(" ") } : result;
    };
    const steps = async (ctx: RunContext): Promise<Omit<AutomationRun, "at" | "sessionId">> => {
      if (a.command || a.script) {
        const code = await automationCommand(a, id, ctx);
        // Stopped by the user, or refused: the agent doesn't go on with half of it.
        if (code === null) return outcome();
        if (!a.prompt) return code === 0 ? ({ status: "done" } as const) : ({ status: "failed", note: `The ${a.script ? "script" : "command"} ended with exit code ${code}.` } as const);
      }
      await send(id, a.prompt, ctx, { note });
      return outcome();
    };
    if (!a.worktree) return work(ctx);
    let wt: { project: string; branch: string; root: string };
    try {
      wt = await env.call<{ project: string; branch: string; root: string }>("code:task-worktree", { project: a.ctx.project.id, unattended: true });
    } catch (e) {
      const note = `Couldn't make its worktree: ${e instanceof Error ? e.message : String(e)}`;
      patch(id, { items: [{ kind: "error", id: newId(), text: note }], archived: true });
      return { status: "failed", note: note.slice(0, 300) };
    }
    patch(id, { workProjectId: wt.project, branch: wt.branch });
    const project = { ...a.ctx.project, id: wt.project, root: wt.root, worktreeOf: a.ctx.project.id, branch: wt.branch };
    const result: Omit<AutomationRun, "at" | "sessionId"> = await work({ ...ctx, project });
    const day = new Date(now).toISOString().slice(0, 16).replace("T", " ");
    try {
      const done = await env.call<{ branch: string; baseBranch: string; files: string[] }>("code:task-worktree-done", { project: wt.project, message: `${a.name} (automation, ${day})`, unattended: true });
      const saved = done.files.length
        ? `${done.files.length} ${done.files.length === 1 ? "file" : "files"} changed, committed on ${done.branch} (from ${done.baseBranch}).`
        : "Nothing changed; its branch was removed.";
      const s = sessions.get(id);
      if (s) patch(id, { items: [...s.items, { kind: "user", id: newId(), text: `(Sent by NeuralGTR Code, not the user.) Automation run ended. ${saved}`, at: Date.now(), auto: "background" }], archived: true });
      return { ...result, ...(done.files.length ? { branch: done.branch } : {}), note: [result.note, saved].filter(Boolean).join(" ") };
    } catch (e) {
      const note = `Its work couldn't be saved on its branch: ${e instanceof Error ? e.message : String(e)}`;
      const s = sessions.get(id);
      if (s) patch(id, { items: [...s.items, { kind: "error", id: newId(), text: note }] });
      return { status: "failed", note: note.slice(0, 300) };
    }
  }

  /** Runs the automations that are due. One missed while the app was closed runs once when it opens, not once per miss. */
  function tick(): void {
    const now = Date.now();
    syncWatches();
    for (const a of automations) {
      if (!a.enabled || a.nextAt === null || a.nextAt > now) continue;
      patchAutomation(a.id, { nextAt: nextRun(a.schedule, now) });
      const events = pending.get(a.id);
      pending.delete(a.id);
      if (a.schedule.kind !== "event") startAutomation(a, now);
      else if (events) startAutomation(a, now, eventNote(a.schedule, events));
    }
  }

  /** A browser was paired with this app: its tools are offered (a call while it is closed says how to connect it). */
  // Paired, or signed in to an account an extension can pair through (it connects within its next look, every 30 s).
  const userBrowserPaired = () => {
    const s = env.userBrowser?.status();
    return !!s && (s.paired > 0 || !!s.account);
  };
  const noUserBrowser = { port: null, error: "The browser extension can only connect to the desktop app or ngtr.", connected: [], paired: 0 };

  async function run(cmd: HostCommand): Promise<unknown> {
    switch (cmd.type) {
      case "browser.status":
        return env.userBrowser?.status() ?? noUserBrowser;
      case "browser.pair":
        return env.userBrowser?.pair() ?? noUserBrowser;
      case "browser.pair-cancel":
        return env.userBrowser?.cancelPair();
      case "browser.call": {
        if (!isUserBrowserTool(cmd.tool)) return { ok: false, output: `Unknown tool ${cmd.tool}.` };
        if (!env.userBrowser) return { ok: false, output: noUserBrowser.error };
        return env.userBrowser.call(cmd.tool, cmd.args && typeof cmd.args === "object" ? cmd.args : {}, undefined, { client: "NeuralGTR chat" });
      }
      case "session.create": {
        // Only start_helper makes a helper: a client can't tie a session to a lead. A claim is the host's own record of a
        // turn it started: one from a client would be continued on the next start with a run context no guard checked.
        const { lead: _lead, claim: _claim, redo: _redo, ...made } = cmd.session;
        void _lead;
        void _claim;
        void _redo;
        const s = { ...made, updatedAt: Date.now() };
        sessions.set(s.id, s);
        emit({ type: "session.put", session: s });
        persist(s.id);
        return;
      }
      case "session.delete":
        stop(cmd.id);
        redoStacks.delete(cmd.id);
        void env.call("code:secret-forget", { project: sessions.get(cmd.id)?.projectId, session: cmd.id }).catch(() => undefined);
        warmer.forget(cmd.id);
        background.delete(cmd.id);
        endings.delete(cmd.id);
        mail.delete(cmd.id);
        ctxs.delete(cmd.id);
        waits.get(cmd.id)?.done();
        if (!sessions.delete(cmd.id)) return;
        dropTimers(cmd.id);
        settled(cmd.id);
        emit({ type: "session.deleted", id: cmd.id });
        await env.store.delete(cmd.id).catch(() => undefined);
        return;
      case "session.cloud": {
        // Once, on a session that has never run and never had one: a session's tools never move between this computer
        // and a cloud computer (a turn that started here never continues there, and a cloud session never comes back).
        const s = sessions.get(cmd.id);
        const c = cmd.cloud;
        if (!s || s.cloud || runs.has(cmd.id) || s.items.some((it) => it.kind === "user")) return;
        if (!c || typeof c.repo !== "string" || typeof c.commit !== "string" || !/^[0-9a-f]{40}$/.test(c.commit) || c.repo.length > 300) return;
        patch(cmd.id, { cloud: { repo: c.repo, commit: c.commit }, computer: false });
        return;
      }
      case "session.set": {
        const s = sessions.get(cmd.id);
        if (!s) return;
        const { title, model, variant, agent, computer, mode, unread, archived, local } = cmd.set;
        const change: Partial<CodeSession> = {};
        if (title !== undefined) {
          const t = title.replace(/\s+/g, " ").trim().slice(0, 80);
          if (t) change.title = t;
        }
        if (model !== undefined && model !== s.model) change.model = model;
        // "" goes back to the default; a name that can't be an agent or variant is ignored (the turn reports a missing one).
        if (variant !== undefined && (variant === "" || Object.hasOwn(MODEL_VARIANTS, variant))) change.variant = variant || undefined;
        if (agent !== undefined && (agent === "" || /^[a-z0-9][a-z0-9-]{0,63}$/.test(agent))) change.agent = agent || undefined;
        if (computer !== undefined) change.computer = computer;
        // Switching to plan mode remembers the mode to go back to when the plan is approved.
        if (mode !== undefined) Object.assign(change, mode === "plan" && s.mode !== "plan" ? { mode, workMode: s.mode } : { mode });
        if (unread !== undefined && unread !== !!s.unread) change.unread = unread;
        if (archived !== undefined && archived !== !!s.archived) change.archived = archived;
        if (local !== undefined && local !== !!s.local) change.local = local;
        if (Object.keys(change).length) patch(cmd.id, change);
        return;
      }
      case "session.send":
        return send(cmd.id, cmd.text, cmd.ctx, { attachments: cmd.attachments, command: cmd.command, goal: cmd.goal, run: commandRun(cmd.run) });
      case "session.steer": {
        // Added to the running turn before its next step (loop.ts `inbox`); messages the turn ends without taking are
        // sent as the next message, and so is one that comes while a stopped turn still ends.
        const r = runs.get(cmd.id);
        if (!r || !cmd.text.trim()) return false;
        const item: AgentItem = cmd.queue || r.abort.signal.aborted ? { kind: "user", id: newId(), text: cmd.text, at: Date.now(), queued: true } : { kind: "user", id: newId(), text: cmd.text, at: Date.now(), steer: true };
        setRun(cmd.id, { ...r, queue: [...r.queue, item] });
        return true;
      }
      case "session.mcp-app-call":
        return mcpAppCall(cmd.id, cmd.toolId, cmd.tool, cmd.args);
      case "session.stop-subagent":
        return stopSubagent(cmd.id, cmd.toolId);
      case "session.stop":
        stop(cmd.id);
        return;
      case "session.answer": {
        const r = runs.get(cmd.id);
        if (!r?.pending) return;
        const p = r.pending;
        // Meant for an earlier question: a double tap, or a client that hasn't heard that it was answered elsewhere.
        if (cmd.ask !== undefined && cmd.ask !== p.ask) return;
        setRun(cmd.id, { ...r, pending: null });
        // Any program may send this: only a plain yes is one.
        p.resolve(cmd.approval === "once" || cmd.approval === "always" ? cmd.approval : "deny");
        return;
      }
      case "session.approve-plan": {
        const s = sessions.get(cmd.id);
        if (!s) return;
        const workMode = s.workMode && s.workMode !== "plan" ? s.workMode : "ask";
        const items = s.items.map((it) => (it.kind === "plan" && it.status === "proposed" ? { ...it, status: "approved" as const } : it));
        patch(cmd.id, { items, mode: workMode });
        return send(cmd.id, "The plan is approved. Carry it out now, step by step, and check your work.", cmd.ctx);
      }
      case "session.rewind":
        return rewind(cmd.id, cmd.itemId, cmd.project.id, cmd.restore);
      case "session.redo":
        return redo(cmd.id, cmd.project.id);
      case "session.compact":
        return compact(cmd.id, cmd.ctx);
      case "automation.save": {
        if (!env.automations) throw new Error(say("hostErrors.automationsElsewhere"));
        const input = checkInput(cmd.automation);
        const now = Date.now();
        const was = input.id ? automations.find((a) => a.id === input.id) : undefined;
        if (!was && automations.length >= MAX_AUTOMATIONS) throw new Error(say("hostErrors.automationsFull", { max: MAX_AUTOMATIONS }));
        const a: Automation = {
          createdAt: now,
          lastRun: null,
          runs: { day: dayOf(now), count: 0 },
          ...was,
          ...input,
          id: was?.id ?? newId(),
          listening: undefined,
          nextAt: input.enabled ? nextRun(input.schedule, now) : null,
        };
        // The user approves the exact command, or the script as it is, now, in the app's native dialog; a run checks that it is still that one.
        if (a.command || a.script) {
          const approved = await env.call<boolean>("code:automation-approve", { project: a.ctx.project.id, automation: a.id, name: a.name, ...(a.script ? { script: a.script } : { command: a.command }) });
          if (approved !== true) throw new Error(say("hostErrors.automationNotAllowed", { kind: a.script ? "script" : "command" }));
        } else if (was?.command || was?.script) void env.call("code:automation-forget", { automation: a.id }).catch(() => undefined);
        pending.delete(a.id);
        // Told again even when nothing about it changed, so a server that couldn't be reached is tried at once.
        if (a.schedule.kind === "event") watched = "";
        saveAutomations(was ? automations.map((x) => (x.id === a.id ? a : x)) : [...automations, a]);
        syncWatches();
        return a;
      }
      case "automation.delete":
        if (automations.some((a) => a.id === cmd.id && (a.command || a.script))) void env.call("code:automation-forget", { automation: cmd.id }).catch(() => undefined);
        saveAutomations(automations.filter((a) => a.id !== cmd.id));
        syncWatches();
        return;
      case "automation.run": {
        const a = automations.find((x) => x.id === cmd.id);
        if (!a) throw new Error(say("hostErrors.automationGone"));
        return startAutomation(a, Date.now());
      }
      case "workspaces.set": {
        if (!env.workspaces) return;
        workspaces = readWorkspaces(cmd.workspaces);
        void env.workspaces.save(workspaces).catch(() => undefined);
        return;
      }
      case "sessions.import": {
        let added = 0;
        for (const raw of cmd.sessions) {
          if (sessions.has(raw.id)) continue;
          const s = { ...raw, items: unfinishedStopped(raw.items), redo: undefined };
          sessions.set(s.id, s);
          emit({ type: "session.put", session: s });
          await env.store.put(s).catch(() => undefined);
          added++;
        }
        return added;
      }
    }
  }

  return {
    // `run` answers each command with its HostResults type; TypeScript can't follow that through the switch.
    handle: (cmd) => run(cmd) as Promise<never>,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    since(after) {
      if (after >= seq) return [];
      // Kept events run from recent[0].seq to seq without gaps.
      if (!recent.length || after < recent[0].seq - 1) return null;
      return recent.slice(after - recent[0].seq + 1);
    },
    async close() {
      if (closing) return;
      closing = true;
      const unsaved = [...saveTimers.keys()].flatMap((id) => sessions.get(id) ?? []);
      for (const id of [...saveTimers.keys()]) dropTimers(id);
      // After the writes already on their way, so an older one can't land last.
      await Promise.all(writes);
      await Promise.all(unsaved.map((s) => env.store.put(stored(s)).catch(() => undefined)));
    },
    snapshot: () => ({
      loaded,
      sessions: Object.fromEntries(sessions),
      running: Object.fromEntries([...runs].map(([id, r]) => [id, view(r)])),
      automations,
      seq,
    }),
    load() {
      loading ??= (async () => {
        const all = await env.store.loadAll().catch(() => []);
        for (const s of all) if (!sessions.has(s.id)) sessions.set(s.id, { ...s, items: unfinishedStopped(s.items), redo: undefined });
        loaded = true;
        emit({ type: "sessions.loaded", sessions: [...sessions.values()] });
        recoverTurns();
        if (env.workspaces) {
          const kept = await env.workspaces.load().catch(() => null);
          if (kept) workspaces ??= kept;
        }
        if (env.automations) {
          // Events aren't kept: one that was waiting when the app closed is gone, and nothing is listened to yet.
          automations = (await env.automations.load().catch(() => [])).map((a) => cutShort(a.schedule.kind === "event" ? { ...a, nextAt: null, listening: undefined } : a));
          emit({ type: "automations.changed", automations });
          setInterval(tick, AUTOMATION_TICK_MS);
          tick();
        }
      })();
      return loading;
    },
  };
}
