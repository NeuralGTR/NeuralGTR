/**
 * The agent host (docs/product/agent-host.md): owns NeuralGTR Code's sessions and runs their turns. Clients drive it
 * only through protocol commands (`handle`) and see it only through protocol events (`subscribe`), so the same host
 * can run in the page today and in a background process later. Everything outside it (the desktop app's tools, the
 * model, settings, rules, storage) comes in through `HostEnv`; nothing here touches the window, React or storage.
 */

import type { ToolRunResult } from "@/lib/desktop/desktop-bridge";
import { identityBlock } from "@/lib/models/identity";
import { isComputerTool } from "@/lib/desktop/computer";
import { isWebTool, type runWebTool } from "@/lib/tools/web-tools";
import type { Attachment } from "@/types/chat";
import type { ModelInfo } from "@/lib/chat/api-client";

import { MAX_AUTOMATIONS, MAX_AUTOMATION_STEPS, blockedReason, checkInput, counted, dayOf, nextRun, type Automation, type AutomationRun } from "./automations";
import { allSkills, builtInSkill, type CustomList } from "./commands";
import type { CodeSettings } from "./code-settings";
import { shownInstructions, touchedPaths, withInstructions } from "./instructions";
import { filesRestoredNote, newId, runAgent, type AgentItem, type BackgroundJob, type RunOptions, type RunScript } from "./loop";
import { sessionTranscript } from "./compaction";
import { goalActive, goalCheckPrompt, goalContinue, goalMessage, goalTransition, madeProgress, parseVerdict, startGoal, type GoalState } from "./goal";
import { agentSystemPrompt, subagentSystemPrompt } from "./prompt";
import { searchSessions, sessionSearchReport } from "./session-search";
import type { RuleKind } from "./project-rules";
import {
  firstChange,
  type Approval,
  type CodeSession,
  type HostCommand,
  type HostEvent,
  type HostResults,
  type HostView,
  type RewindRestore,
  type RunContext,
  type RunView,
} from "./protocol";
import { COMMAND_TOOLS, commandRule, denyReason, isMcpTool, needsApproval, type McpToolInfo } from "./tools";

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
  /** Saved command rules per project (docs/product/desktop.md#saved-approvals). */
  rules: { read: (projectId: string, kind: RuleKind) => string[]; write: (projectId: string, kind: RuleKind, rules: readonly string[]) => void };
  store: { loadAll: () => Promise<CodeSession[]>; put: (s: CodeSession) => Promise<void>; delete: (id: string) => Promise<void> };
  /**
   * Code mode's runner (docs/product/desktop.md#code-mode). Only the desktop agent host's Node process has the QuickJS
   * engine (lib/agent/node/script-engine.ts), so the web app never offers `run_script`.
   */
  runScript?: RunScript;
  /**
   * Where automations are kept (docs/product/desktop.md#automations). Only a host that keeps running without a window
   * (the desktop app's background process) has them; without it the automation commands fail.
   */
  automations?: { load: () => Promise<Automation[]>; save: (list: Automation[]) => Promise<void> };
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
  pending: { toolId: string; resolve: (a: Approval) => void } | null;
  queue: AgentItem[];
}

/** How many times turn_end hooks may send the agent back to work for one message. */
const TURN_END_ROUNDS = 3;

/** A tool that was waiting or running (also inside a subagent, or a subagent in the background) when the app closed didn't finish. */
function unfinishedStopped(items: AgentItem[]): AgentItem[] {
  return items.map((it) =>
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

/** Background subagents running at once in one session (docs/product/desktop.md#subagents-in-the-background). */
export const MAX_BACKGROUND_SUBAGENTS = 4;
/** How much of a background subagent's report the note to the agent carries. */
const BACKGROUND_REPORT_CHARS = 20_000;

/** A background subagent: its own signal, and what the host lays over its `task` item (steps, status, report). */
interface BackgroundRun {
  abort: AbortController;
  state: { sub: AgentItem[]; background: NonNullable<Extract<AgentItem, { kind: "tool" }>["background"]> };
}

export function createHost(env: HostEnv): AgentHost {
  const sessions = new Map<string, CodeSession>();
  const runs = new Map<string, Run>();
  // Background subagents per session (by their task item's id), and the endings the agent hasn't been told about yet.
  const background = new Map<string, Map<string, BackgroundRun>>();
  const endings = new Map<string, string[]>();
  const listeners = new Set<(ev: HostEvent) => void>();
  const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const mcpErrorsShown = new Map<string, string>();
  let seq = 0;
  let loading: Promise<void> | null = null;
  let loaded = false;
  let automations: Automation[] = [];

  // Events go out with the `seq` added here, so every event has one and they only ever grow.
  type EventBody = HostEvent extends infer E ? (E extends HostEvent ? Omit<E, "seq"> : never) : never;
  const recent: HostEvent[] = [];
  const emit = (ev: EventBody) => {
    const full = { ...ev, seq: ++seq } as HostEvent;
    recent.push(full);
    if (recent.length > REPLAY) recent.splice(0, recent.length - REPLAY);
    for (const fn of listeners) fn(full);
  };

  const persist = (id: string) => {
    clearTimeout(saveTimers.get(id));
    saveTimers.set(
      id,
      setTimeout(() => {
        saveTimers.delete(id);
        const s = sessions.get(id);
        // Streaming flags aren't saved: a reloaded session isn't running.
        if (s) void env.store.put({ ...s, items: s.items.map((it) => (it.kind === "assistant" ? { ...it, streaming: false } : it)) }).catch(() => undefined);
      }, 600),
    );
  };

  // A turn's own copy of its items still has a background subagent's task item as it started: what the subagent did since
  // is laid over it on every change, so neither the turn nor the subagent undoes the other's updates.
  const overlay = (id: string, items: AgentItem[]): AgentItem[] => {
    const jobs = background.get(id);
    if (!jobs?.size) return items;
    return items.map((it) => {
      const job = it.kind === "tool" ? jobs.get(it.id) : undefined;
      return job ? ({ ...it, ...job.state } as AgentItem) : it;
    });
  };

  const patch = (id: string, change: Partial<CodeSession>) => {
    const s = sessions.get(id);
    if (!s) return;
    if (change.items) change = { ...change, items: overlay(id, change.items) };
    const { items, ...rest } = change;
    const next = { ...s, ...change, updatedAt: Date.now() };
    sessions.set(id, next);
    const from = items ? firstChange(s.items, items) : 0;
    emit({ type: "session.changed", id, change: { ...rest, updatedAt: next.updatedAt }, ...(items ? { items: { from, items: items.slice(from) } } : {}) });
    persist(id);
  };

  const view = (r: Run): RunView => ({ pending: r.pending ? { toolId: r.pending.toolId } : null, queue: r.queue });
  const setRun = (id: string, r: Run | null) => {
    if (r) runs.set(id, r);
    else runs.delete(id);
    emit({ type: "run.changed", id, run: r ? view(r) : null });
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
      .catch((e: unknown) => ({ ok: false, output: e instanceof Error ? e.message : String(e) }))
      .then((r) => {
        const status = bg.abort.signal.aborted ? "stopped" : r.ok ? "done" : "error";
        update({ background: { status, report: r.output } });
        if (status === "stopped" || !sessions.has(id)) return;
        // Told at the agent's next step, or with the next message when the session is idle (like a background command).
        const report = r.output.length > BACKGROUND_REPORT_CHARS ? `${r.output.slice(0, BACKGROUND_REPORT_CHARS)}\n[report cut]` : r.output;
        endings.set(id, [...(endings.get(id) ?? []), `The background subagent "${job.description}" ${status === "done" ? "ended" : "failed"}. Its report:\n${report}\n`]);
        if (!runs.has(id)) patch(id, { unread: true });
      });
    return null;
  };

  const stop = (id: string) => {
    // Background subagents stop with the session's turn (and on their own when no turn runs).
    for (const bg of background.get(id)?.values() ?? []) bg.abort.abort();
    const r = runs.get(id);
    if (r) {
      r.abort.abort();
      r.pending?.resolve("deny");
    }
    // A command that is running ends too (its whole process group).
    for (const it of sessions.get(id)?.items ?? []) {
      if (it.kind !== "tool") continue;
      if (it.status === "running") void env.call("code:abort", { callId: it.callId }).catch(() => undefined);
      // A subagent's commands run under ids of their own (loop.ts runSubagent).
      for (const sub of it.sub ?? [])
        if (sub.kind === "tool" && sub.status === "running") void env.call("code:abort", { callId: `${it.callId}/${sub.callId}` }).catch(() => undefined);
    }
  };

  const loadCustom = (projectId: string) => env.call<CustomList>("code:custom", { project: projectId }).catch(() => ({ skills: [], commands: [] }) as CustomList);

  const loadMcpTools = async (projectId: string): Promise<{ tools: McpToolInfo[]; servers: string[]; errors: { name: string; error: string }[] }> => {
    try {
      const r = await env.call<{ servers: { name: string; tools: McpToolInfo[]; error: string | null }[] }>("code:mcp-tools", { project: projectId });
      return {
        tools: r.servers.flatMap((s) => s.tools),
        servers: r.servers.filter((s) => s.tools.length).map((s) => s.name),
        errors: r.servers.flatMap((s) => (s.error ? [{ name: s.name, error: s.error }] : [])),
      };
    } catch (e) {
      return { tools: [], servers: [], errors: [{ name: "(all)", error: e instanceof Error ? e.message : String(e) }] };
    }
  };

  /** Sends a message and runs the agent until it finishes, stops or proposes a plan. */
  async function send(id: string, text: string, ctx: RunContext, attachments: Attachment[] = [], command?: string, goal?: boolean): Promise<void> {
    const s0 = sessions.get(id);
    if (!s0 || runs.has(id) || (!text.trim() && !attachments.length)) return;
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
    setRun(id, { abort, pending: null, queue: [] });
    let left: AgentItem[] = [];
    try {
      const items: AgentItem[] = [...s0.items];
      const prefs = env.settings();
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
      // Images for a model that can't see: described once by one of our vision models (lib/chat/image-describe.ts).
      if (ctx.describer && attachments.some((a) => a.kind === "image")) {
        try {
          attachments = await env.describe(attachments, ctx.describer, AbortSignal.timeout(180_000));
        } catch (e) {
          items.push({ kind: "error", id: newId(), text: e instanceof Error ? e.message : String(e) });
        }
      }
      items.push({ kind: "user", id: newId(), text, at: Date.now(), ...(attachments.length ? { attachments } : {}), ...(command ? { command } : {}) });
      const title = s0.title === "New session" ? ((command ?? text).trim() || attachments.map((a) => a.name).join(", ")).replace(/\s+/g, " ").trim().slice(0, 60) : s0.title;
      patch(id, { items, title, model: ctx.model });

      // Saved command rules belong to the project: a worktree session uses its project's.
      const rulesId = ctx.project.worktreeOf ?? ctx.project.id;
      // Read fresh every turn, so edits to AGENTS.md and new skills apply right away.
      const [instructions, custom] = await Promise.all([env.call<string | null>("code:instructions", { project: ctx.project.id }).catch(() => null), loadCustom(ctx.project.id)]);
      const off = env.skillsOff();
      const skills = allSkills(custom, off);
      // Subfolder AGENTS.md files already shown in this session; each is added to a tool result once.
      const shown = shownInstructions(items);
      const mode = () => sessions.get(id)?.mode ?? "ask";
      // MCP servers (docs/product/desktop.md#mcp-servers): started or reused by the desktop app; one that fails is
      // reported once (until its error changes), the others still work.
      const mcp = prefs.mcp ? await loadMcpTools(ctx.project.id) : { tools: [], servers: [], errors: [] };
      const freshErrors = mcp.errors.filter((e) => mcpErrorsShown.get(`${ctx.project.id}:${e.name}`) !== e.error);
      for (const e of mcp.errors) mcpErrorsShown.set(`${ctx.project.id}:${e.name}`, e.error);
      if (freshErrors.length) {
        items.push(...freshErrors.map((e): AgentItem => ({ kind: "error", id: newId(), text: `MCP server ${e.name} isn't available: ${e.error}` })));
        patch(id, { items });
      }
      const options: RunOptions = {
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
          computer: sessions.get(id)?.computer !== false,
          skills,
          userInstructions: prefs.instructions,
          subagents: prefs.subagents,
          codeMode,
          mcpServers: mcp.servers,
        }),
        subagent: prefs.subagents
          ? {
              system: subagentSystemPrompt({ projectName: ctx.project.name, root: ctx.project.root, platform: ctx.platform, instructions }),
              editSystem: subagentSystemPrompt({ projectName: ctx.project.name, root: ctx.project.root, platform: ctx.platform, instructions, edit: true }),
              maxSteps: prefs.subagentSteps,
              // Subagents that edit (docs/product/desktop.md#subagents-that-edit): a worktree each, ended into a branch.
              worktree: {
                open: () => env.call<{ project: string; branch: string }>("code:task-worktree", { project: ctx.project.id }),
                done: (project, message) => env.call<{ branch: string; baseBranch: string; files: string[] }>("code:task-worktree-done", { project, message }),
              },
            }
          : undefined,
        maxSteps: s0.automation ? Math.min(prefs.maxSteps, MAX_AUTOMATION_STEPS) : prefs.maxSteps,
        web: prefs.web,
        runScript: codeMode ? env.runScript : undefined,
        mcp: mcp.tools,
        model: ctx.model,
        vision: ctx.modelInfo?.vision,
        mode,
        computer: () => sessions.get(id)?.computer !== false,
        skills: skills.length > 0,
        contextTokens: ctx.contextTokens,
        extra: ctx.extra,
        // Long sessions fold their work into a checkpoint near the window (lib/agent/compaction.ts).
        compact: true,
        needsApproval: (name, args) => needsApproval(name, args, mode(), { rules: env.rules.read(rulesId, "allow"), mcp: mcp.tools }),
        // Deny rules always win: such a command never runs, whatever the mode or an allow rule says.
        // An automation run has no one to ask: a call that would need asking is refused, and the agent is told why.
        // Nor does it run commands outside the sandbox, whatever its mode: no one is watching what they do.
        blocked: (name, args) =>
          denyReason(name, args, env.rules.read(rulesId, "deny")) ??
          (s0.automation &&
          ((!ctx.sandbox && COMMAND_TOOLS.has(name)) || needsApproval(name, args, mode(), { rules: env.rules.read(rulesId, "allow"), mcp: mcp.tools }))
            ? UNATTENDED
            : null),
        inbox: () => {
          const r = runs.get(id);
          if (!r?.queue.length) return [];
          setRun(id, { ...r, queue: [] });
          return r.queue;
        },
        // Background commands that ended, so the agent is told instead of polling read_background.
        notices: async () => {
          const commands = await env.call<string[]>("code:background-ended", { project: ctx.project.id }).catch(() => [] as string[]);
          const ended = endings.get(id) ?? [];
          endings.delete(id);
          return [...commands, ...ended];
        },
        background: (job) => startBackground(id, job),
        approve: (tool) =>
          new Promise<Approval>((resolve) => {
            const r = runs.get(id);
            if (!r || abort.signal.aborted) return resolve("deny");
            setRun(id, {
              ...r,
              pending: {
                toolId: tool.id,
                resolve: (a) => {
                  if (a === "always") {
                    const allowed = env.rules.read(rulesId, "allow");
                    if (isMcpTool(tool.name)) env.rules.write(rulesId, "allow", [...allowed, tool.name]);
                    else if (tool.name === "run_command") {
                      const rule = commandRule(String(tool.args.command ?? ""));
                      if (rule) env.rules.write(rulesId, "allow", [...allowed, rule]);
                    } else if (tool.name !== "task" && mode() === "ask") patch(id, { mode: "auto-edit" });
                  }
                  resolve(a);
                },
              },
            });
          }),
        exec: async (name, args, callId, project = ctx.project.id) => {
          // Web tools run on our server, like in chats (lib/tools/web-tools.ts).
          if (isWebTool(name)) {
            const r = await env.webTool(name, args, abort.signal);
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
          // Earlier sessions of this project (lib/agent/session-search.ts), from the host's own store.
          if (name === "search_sessions") {
            const query = String(args.query ?? "").trim();
            if (!query) throw new Error("query is required: words to look for in earlier sessions.");
            const mine = [...sessions.values()].filter((x) => x.id !== id && x.projectId === s0.projectId);
            return { output: sessionSearchReport(searchSessions(mine, query, 8), query) };
          }
          if (isComputerTool(name)) return env.call<ToolRunResult>("computer:tool", { project: ctx.project.id, name, args, callId });
          if (isMcpTool(name)) return env.call<ToolRunResult>("code:mcp-call", { project: ctx.project.id, name, args, callId, hooks: prefs.hooks });
          const r = await env.call<ToolRunResult>("code:tool", { project, name, args, callId, hooks: prefs.hooks, format: prefs.format });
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
        complete: env.complete,
        update: (next) => patch(id, { items: next }),
        signal: abort.signal,
      };
      let run = await runAgent(options);
      // turn_end hooks (docs/product/desktop.md#hooks): one that exits 2 sends its output back and the agent goes on,
      // at most TURN_END_ROUNDS times per message so a hook that always fails can't keep it running.
      for (let round = 0; prefs.hooks && run.end === "done" && !abort.signal.aborted && round <= TURN_END_ROUNDS; round++) {
        const last = [...run.items].reverse().find((it) => it.kind === "assistant");
        const r = await env
          .call<{ feedback: string | null; notes: string[] }>("code:hooks-turn-end", { project: ctx.project.id, reply: last?.kind === "assistant" ? last.text : "" })
          .catch((e: unknown) => ({ feedback: null, notes: [`turn_end hooks didn't run: ${e instanceof Error ? e.message : String(e)}`] }));
        const notes: AgentItem[] = r.notes.map((t) => ({ kind: "error", id: newId(), text: t }));
        if (!r.feedback || round === TURN_END_ROUNDS) {
          const stopped: AgentItem[] = r.feedback ? [{ kind: "error", id: newId(), text: `A turn_end hook still reports a problem after ${TURN_END_ROUNDS} rounds:\n${r.feedback}` }] : [];
          if (notes.length || stopped.length) patch(id, { items: [...run.items, ...notes, ...stopped] });
          break;
        }
        run = await runAgent({
          ...options,
          items: [...run.items, ...notes, { kind: "user", id: newId(), text: `${r.feedback}\n\nA hook reported this when you finished. Fix it, then finish again.`, at: Date.now(), auto: "hook" }],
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
            { onDelta: (t) => void (reply += t), onFinish: () => undefined },
            abort.signal,
          );
          const verdict = parseVerdict(reply);
          goalState = goalTransition(goalState, verdict ? { type: "verdict", verdict } : { type: "check-failed", error: "the model's answer wasn't a verdict." });
          patch(id, { goal: goalState });
          if (goalState.status !== "working" || !verdict) break;
          from = run.items.length;
          run = await runAgent({ ...options, items: [...run.items, { kind: "user", id: newId(), text: goalContinue(verdict, goalState), at: Date.now(), auto: "goal" }] });
        } catch (e) {
          goalState = goalTransition(goalState, abort.signal.aborted ? { type: "stop" } : { type: "check-failed", error: e instanceof Error ? e.message : String(e) });
          patch(id, { goal: goalState });
        }
      }
    } finally {
      left = abort.signal.aborted ? [] : (runs.get(id)?.queue ?? []);
      setRun(id, null);
      // Marked until the user opens it (the page clears it at once when the session is open). A new turn brings it back.
      patch(id, { unread: true, ...(sessions.get(id)?.archived ? { archived: false } : {}) });
    }
    // Sent while the turn was ending (or while it waited on the user): the next message.
    if (left.length)
      await send(
        id,
        left.map((it) => (it.kind === "user" ? it.text : "")).join("\n\n"),
        ctx,
      );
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
    if (restore !== "conversation") {
      if (!cp) throw new Error("There is no checkpoint before this message (checkpoints were off), so its files can't be put back.");
      // A checkpoint is the whole folder: restoring it while another session works there would undo that work too.
      const busy = othersRunning(id, projectId);
      if (busy.length) throw new Error(`“${busy[0].title}” is working in this folder. Stop it before rewinding, so its edits aren't undone too.`);
      await env.call<string[]>("code:restore", { project: projectId, id: cp.snapshot });
    }
    if (restore === "files") {
      patch(id, { items: [...s.items, { kind: "user", id: newId(), text: filesRestoredNote(text), at: Date.now(), auto: "files-restored" }] });
      return "";
    }
    patch(id, { items: s.items.slice(0, cp ? cpAt : picked), todos: [] });
    return text;
  }

  // ---- automations ----

  const saveAutomations = (list: Automation[]) => {
    automations = list;
    emit({ type: "automations.changed", automations: list });
    void env.automations?.save(list).catch(() => undefined);
  };
  const patchAutomation = (id: string, change: Partial<Automation>) => saveAutomations(automations.map((a) => (a.id === id ? { ...a, ...change } : a)));
  const finish = (id: string, run: AutomationRun) => patchAutomation(id, { lastRun: run });

  /** Starts a run of `a` now: the new session's id, or null when it was skipped (the reason goes in its last run). */
  function startAutomation(a: Automation, now: number): string | null {
    const hostRuns = automations.reduce((n, x) => n + (x.runs.day === dayOf(now) ? x.runs.count : 0), 0);
    const busy = othersRunning("", a.ctx.project.id);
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
    patchAutomation(a.id, { runs: counted(a, now), lastRun: { at: now, status: "started", sessionId: s.id } });
    void send(s.id, a.prompt, a.ctx).then(
      () => {
        const last = sessions.get(s.id)?.items.at(-1);
        const failed = last?.kind === "error";
        finish(a.id, { at: now, status: failed ? "failed" : "done", sessionId: s.id, ...(failed ? { note: last.text.slice(0, 300) } : {}) });
      },
      (e: unknown) => finish(a.id, { at: now, status: "failed", sessionId: s.id, note: e instanceof Error ? e.message : String(e) }),
    );
    return s.id;
  }

  /** Runs the automations that are due. One missed while the app was closed runs once when it opens, not once per miss. */
  function tick(): void {
    const now = Date.now();
    for (const a of automations) {
      if (!a.enabled || a.nextAt === null || a.nextAt > now) continue;
      patchAutomation(a.id, { nextAt: nextRun(a.schedule, now) });
      startAutomation(a, now);
    }
  }

  async function run(cmd: HostCommand): Promise<unknown> {
    switch (cmd.type) {
      case "session.create": {
        const s = { ...cmd.session, updatedAt: Date.now() };
        sessions.set(s.id, s);
        emit({ type: "session.put", session: s });
        persist(s.id);
        return;
      }
      case "session.delete":
        stop(cmd.id);
        background.delete(cmd.id);
        endings.delete(cmd.id);
        if (!sessions.delete(cmd.id)) return;
        clearTimeout(saveTimers.get(cmd.id));
        emit({ type: "session.deleted", id: cmd.id });
        await env.store.delete(cmd.id).catch(() => undefined);
        return;
      case "session.set": {
        const s = sessions.get(cmd.id);
        if (!s) return;
        const { title, model, computer, mode, unread, archived } = cmd.set;
        const change: Partial<CodeSession> = {};
        if (title !== undefined) {
          const t = title.replace(/\s+/g, " ").trim().slice(0, 80);
          if (t) change.title = t;
        }
        if (model !== undefined && model !== s.model) change.model = model;
        if (computer !== undefined) change.computer = computer;
        // Switching to plan mode remembers the mode to go back to when the plan is approved.
        if (mode !== undefined) Object.assign(change, mode === "plan" && s.mode !== "plan" ? { mode, workMode: s.mode } : { mode });
        if (unread !== undefined && unread !== !!s.unread) change.unread = unread;
        if (archived !== undefined && archived !== !!s.archived) change.archived = archived;
        if (Object.keys(change).length) patch(cmd.id, change);
        return;
      }
      case "session.send":
        return send(cmd.id, cmd.text, cmd.ctx, cmd.attachments, cmd.command, cmd.goal);
      case "session.steer": {
        // Added to the running turn before its next step (loop.ts `inbox`); messages the turn ends without taking are
        // sent as the next message.
        const r = runs.get(cmd.id);
        if (!r || r.abort.signal.aborted || !cmd.text.trim()) return false;
        setRun(cmd.id, { ...r, queue: [...r.queue, { kind: "user", id: newId(), text: cmd.text, at: Date.now(), steer: true }] });
        return true;
      }
      case "session.stop":
        stop(cmd.id);
        return;
      case "session.answer": {
        const r = runs.get(cmd.id);
        if (!r?.pending) return;
        const p = r.pending;
        setRun(cmd.id, { ...r, pending: null });
        p.resolve(cmd.approval);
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
      case "automation.save": {
        if (!env.automations) throw new Error("Automations run only in the desktop app.");
        const input = checkInput(cmd.automation);
        const now = Date.now();
        const was = input.id ? automations.find((a) => a.id === input.id) : undefined;
        if (!was && automations.length >= MAX_AUTOMATIONS) throw new Error(`You can have up to ${MAX_AUTOMATIONS} automations.`);
        const a: Automation = {
          createdAt: now,
          lastRun: null,
          runs: { day: dayOf(now), count: 0 },
          ...was,
          ...input,
          id: was?.id ?? newId(),
          nextAt: input.enabled ? nextRun(input.schedule, now) : null,
        };
        saveAutomations(was ? automations.map((x) => (x.id === a.id ? a : x)) : [...automations, a]);
        return a;
      }
      case "automation.delete":
        saveAutomations(automations.filter((a) => a.id !== cmd.id));
        return;
      case "automation.run": {
        const a = automations.find((x) => x.id === cmd.id);
        if (!a) throw new Error("That automation is gone.");
        return startAutomation(a, Date.now());
      }
      case "sessions.import": {
        let added = 0;
        for (const raw of cmd.sessions) {
          if (sessions.has(raw.id)) continue;
          const s = { ...raw, items: unfinishedStopped(raw.items) };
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
        for (const s of all) if (!sessions.has(s.id)) sessions.set(s.id, { ...s, items: unfinishedStopped(s.items) });
        loaded = true;
        emit({ type: "sessions.loaded", sessions: [...sessions.values()] });
        if (env.automations) {
          automations = await env.automations.load().catch(() => []);
          emit({ type: "automations.changed", automations });
          setInterval(tick, AUTOMATION_TICK_MS);
          tick();
        }
      })();
      return loading;
    },
  };
}
