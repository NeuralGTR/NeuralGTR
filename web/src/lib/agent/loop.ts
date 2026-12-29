/**
 * NeuralGTR Code's agent loop (docs/product/code.md): send the session to the model
 * with the tools, stream its reply, run the tools it calls (asking the user first where the mode says
 * so), send the results back, and repeat until it answers without calling a tool. It runs in the page,
 * which already reaches every model (GTR, the user's providers, local models); the tools run in the
 * desktop app's main process. Kept free of React so it can be tested with a fake model.
 */

import type { BrowserHas } from "@/lib/browser/agent-browser";
import { LimitReached, StreamCut, type StreamHandlers } from "@/lib/chat/api-client";
import type { ReadProgress } from "@/lib/chat/sse";
import { messageContent, type ContentPart } from "@/lib/chat/attachment-content";
import type { Attachment } from "@/types/chat";
import type { ToolRunResult } from "@/lib/desktop/desktop-bridge";
import type { MediaKind } from "@/lib/media/media";
import { replyCost } from "@/lib/chat/chat-usage";
import { translator } from "@/lib/i18n/core";
import type { ModelPricing } from "@/lib/models/catalog";
import { repairToolCall } from "@/lib/tools/repair";
import { CODE_OUTPUT_CHARS, CODE_OUTPUT_LINES, READ_OUTPUT_TOOL, isOutputTool, keepWhole, runOutputTool } from "@/lib/tools/tool-output";

import { BUILT_IN_AGENTS, subagentLines, subagents as subagentsOf, type AgentDef } from "./agents";
import { canCompact, compactAtChars, compactionMessage, lastCompaction, shouldCompact, startCompaction } from "./compaction";
import { fitMessages, learnDensity, learnOverflow, MAX_OVERFLOWS, messageBudget, messageChars, replyTokens, windowOf, charsPerToken, type Message } from "@/lib/chat/fit";
import { LEFT_OUT, learnLimit, leftOut, PICTURE_LIMIT, pictureLimit, tighter, type Picture, type PictureLimit } from "./pictures";
import { splitForScript, type ScriptMcpTool } from "./mcp-script";
import type { ScriptCall, ScriptResult } from "./script";
import { subagentTree, type SubagentTree } from "./subagent-tree";
import { NESTED_TASK, editingSubagentTools, subagentTools, toolKind, toolsFor, type McpToolInfo, type Mode, type ToolSpec } from "./tools";

export interface AgentToolCall {
  id: string;
  name: string;
  arguments: string;
}

export type ToolStatus = "waiting" | "running" | "done" | "error" | "denied" | "stopped";

export type AgentItem =
  /** `auto`: sent by the app, not typed by the user, and which note it is: shown as a line, never as their message. */
  /** `attachments`: files and images the user attached to the task (sent like a chat message's). */
  /** `steer`: typed while the agent was working and added to that turn (docs/product/code.md#steering). */
  /** `queued`: typed while the agent was working, to be sent as the next message when the turn ends instead. */
  /** `auto: "team"`: from another session of the project (a lead's brief, a helper's end, a message; lib/agent/team.ts); `from` names it. */
  | {
      kind: "user";
      id: string;
      text: string;
      at: number;
      auto?: "file-nudge" | "step-limit" | "hook" | "background" | "files-restored" | "goal" | "team" | "recovery" | "continue" | "instructions";
      attachments?: Attachment[];
      command?: string;
      steer?: boolean;
      queued?: boolean;
      from?: { id: string; title: string };
    }
  | {
      kind: "assistant";
      id: string;
      text: string;
      reasoning?: string;
      calls: AgentToolCall[];
      at: number;
      streaming?: boolean;
      /** While streaming: the tool call the model is writing now (a write_file's whole file can take a while). */
      drafting?: { name: string; path?: string; chars: number };
      /** While waiting to try again (a lost connection, a rate limit), what the waiting line says. */
      retry?: string;
      /** While waiting for the first words: how much of the prompt a model on this computer has read. */
      reading?: ReadProgress;
      /** Every retry this step needed (waits, a reply cut off and continued, a checkpoint after an overflow), kept for the transcript. */
      retries?: string[];
      /** The provider's own token count for this step, when it sent one (`cached` is inside `input`). */
      usage?: { input: number; output: number; cached?: number };
      /** The model that wrote it. */
      model?: string;
      /** US dollars for this step at the catalog's list price, when the model has one and the provider sent a count. */
      cost?: number;
    }
  | {
      kind: "tool";
      id: string;
      callId: string;
      name: string;
      args: Record<string, unknown>;
      status: ToolStatus;
      output: string;
      edit?: ToolRunResult["edit"];
      /** Every file the call changed when it changed several (apply_patch); `edit` is the first. */
      edits?: ToolRunResult["edits"];
      exitCode?: number;
      /** A picture for the model (a screenshot, an image file it opened), as a data URL: sent in a message after the tool results. */
      image?: string;
      /** show_artifact's file, as it was then: the card the user opens (never sent to the model). */
      artifact?: ToolRunResult["artifact"];
      /** An MCP server's page for this result, shown under the call (docs/product/code.md#mcp-apps); never sent to the model. */
      app?: ToolRunResult["app"];
      /** A `task` call's subagent: its own steps, shown under the call (only its report goes to the model). */
      sub?: AgentItem[];
      /**
       * A `task` call's subagent: its id (a later `task` with `resume` gives it more work with this context), which agent
       * it is, and the branch an editing one's work is on. `parent`: the subagent that started it (its own steps, with this
       * call among them, are that one's `sub`), so the tree can be read from any item; unset for the main agent's.
       */
      subagent?: { id: string; agent: string; branch?: string; parent?: string };
      /** A `task` call run in the background: the call returns at once, and its report reaches the model when it ends. */
      background?: { status: "running" | "done" | "error" | "stopped"; report?: string };
      /** The output was long: the model got its head and tail, the whole text is saved under this id (read_output). */
      outputId?: string;
      /** Shown with the approval question: what a plugin's permission hook said about this call (host.ts). */
      notice?: string;
      /** Asked about every time (tools.ts `askedEveryTime`): the answer can only be for this call. */
      onceOnly?: true;
    }
  | {
      kind: "plan";
      id: string;
      plan: string;
      status: "proposed" | "approved" | "changed";
    }
  | {
      kind: "checkpoint";
      id: string;
      snapshot: string;
      at: number;
      label: string;
    }
  /**
   * The work before it, folded into a checkpoint when the session neared the model's window
   * (lib/agent/compaction.ts): sent in place of everything before it. `steps`: how many items it covers.
   */
  | { kind: "compaction"; id: string; at: number; status: "running" | "done" | "failed"; text: string; steps: number; error?: string; /** Written by the app from the session, when the model wrote none. */ byApp?: true }
  /** `limit`: a usage limit stopped the turn (LimitReached), not the model or a tool. */
  | { kind: "error"; id: string; text: string; limit?: true };

export interface Todo {
  content: string;
  status: "pending" | "in_progress" | "completed";
}

/** The files a finished tool call changed: all of an apply_patch's, else its one edit. */
export const toolEdits = (it: Extract<AgentItem, { kind: "tool" }>): NonNullable<ToolRunResult["edits"]> =>
  it.status !== "done" ? [] : (it.edits ?? (it.edit ? [it.edit] : []));

/** The `path` of a tool call whose JSON arguments are still arriving, once it is complete. */
export function draftPath(args: string): string | undefined {
  const m = /"path"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(args);
  if (!m) return undefined;
  try {
    return JSON.parse(`"${m[1]}"`) as string;
  } catch {
    return m[1];
  }
}

export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

/** The pictures the items after `from` would send, oldest first: what the user attached and what the agent's tools returned. */
function picturesIn(items: readonly AgentItem[]): Picture[] {
  return items.flatMap((it): Picture[] =>
    it.kind === "user"
      ? (it.attachments ?? []).flatMap((a) => (a.kind === "image" && a.dataUrl ? [{ id: a.id, chars: a.dataUrl.length, user: true }] : []))
      : it.kind === "tool" && it.status === "done" && it.image
        ? [{ id: it.id, chars: it.image.length }]
        : [],
  );
}

/** The pictures a request sends: the newest that fit the limit, none to a model that can't see. */
export function sentPictures(items: readonly AgentItem[], vision?: boolean, limit: PictureLimit = PICTURE_LIMIT): Picture[] {
  if (vision === false) return [];
  const all = picturesIn(items.slice(lastCompaction(items) + 1));
  const out = leftOut(all, limit);
  return all.filter((p) => !out.has(p.id));
}

/**
 * The session as chat messages. Every tool call gets a result, also ones that never ran (stopped). After a
 * compaction only its checkpoint and what came later are sent, and of the pictures only the newest (pictures.ts).
 */
export function toMessages(items: readonly AgentItem[], system: string, vision?: boolean, limit: PictureLimit = PICTURE_LIMIT): Message[] {
  const out: Message[] = [{ role: "system", content: system }];
  const results = new Map<string, Extract<AgentItem, { kind: "tool" }>>();
  for (const it of items) if (it.kind === "tool") results.set(it.callId, it);
  const compacted = lastCompaction(items);
  if (compacted >= 0) out.push({ role: "user", content: compactionMessage(items, compacted) });
  const pictures = new Set(sentPictures(items, vision, limit).map((p) => p.id));
  // The model goes on from its own reasoning within a turn; once the user has written again, the older reasoning has done its work.
  const turn = items.findLastIndex((it) => it.kind === "user" && !it.auto);
  for (const [at, it] of items.entries()) {
    if (at <= compacted) continue;
    if (it.kind === "user") {
      if (!it.attachments?.length) {
        out.push({ role: "user", content: it.text });
        continue;
      }
      const attachments = vision === false ? it.attachments : it.attachments.filter((a) => a.kind !== "image" || !a.dataUrl || pictures.has(a.id));
      const gone = it.attachments.length - attachments.length;
      out.push({ role: "user", content: messageContent({ content: [...Array<string>(gone).fill(LEFT_OUT), it.text].join("\n"), attachments }, { vision }) });
    } else if (it.kind === "assistant") {
      if (!it.text && !it.calls.length) continue;
      out.push({
        role: "assistant",
        content: it.text || null,
        ...(it.calls.length
          ? {
              tool_calls: it.calls.map((c) => ({
                id: c.id,
                type: "function" as const,
                function: { name: c.name, arguments: c.arguments || "{}" },
              })),
              ...(it.reasoning && at > turn ? { reasoning_content: it.reasoning } : {}),
            }
          : {}),
      });
      for (const c of it.calls) {
        const r = results.get(c.id);
        const content =
          !r || r.status === "waiting" || r.status === "running" || (r.status === "stopped" && !r.output.startsWith(SUBAGENT_STOPPED))
            ? "Not run: the user stopped the task."
            : r.status === "denied"
              ? "The user declined this call. Ask them what they want, or try another way."
              : r.status === "error"
                ? `Error: ${r.output}`
                : r.output;
        out.push({ role: "tool", tool_call_id: c.id, content });
      }
      // Tool results are text only in the OpenAI format, so a picture follows as a user message with the image.
      const images = it.calls.map((c) => results.get(c.id)).filter((r) => r?.status === "done" && r.image);
      // A model known not to read images gets a note instead of a picture its server would reject.
      if (images.length)
        out.push(
          vision === false
            ? { role: "user", content: "(Sent by the app, not the user.) You can't see images, so the picture can't be shown to you. If the task needs it, tell the user to pick a model that reads images." }
            : {
                role: "user",
                content: [
                  { type: "text", text: `(Sent by the app, not the user.) ${images.length === 1 ? "The picture" : "The pictures, in order,"} from your tool call${images.length === 1 ? "" : "s"}:` },
                  ...images.map((r): ContentPart => (pictures.has(r!.id) ? { type: "image_url", image_url: { url: r!.image! } } : { type: "text", text: LEFT_OUT })),
                ],
              },
        );
    }
  }
  return out;
}

/** What the app says when the model shows code instead of writing it (`wantsFileNudge`). */
/** The app's note after the user put the files back but kept the conversation (a rewind of files only). */
export const filesRestoredNote = (before: string) =>
  `(Sent by NeuralGTR Code, not the user.) The user put the project's files back to how they were before the message "${before.length > 200 ? `${before.slice(0, 200)}…` : before}". Every edit made since then is undone, also the ones above: read a file again before you change it. Don't redo the work unless the user asks.`;

export const FILE_NUDGE =
  "(Sent by NeuralGTR Code, not the user.) You showed code in your reply but wrote no files. Create or change the files in the project with write_file or edit_file instead of showing the code, then say briefly what you did.";

/**
 * True when the model's last reply shows a sizeable code block but nothing was written since the user's
 * last message: models not trained for agent tools often answer as in a chat. The loop then asks once,
 * per user message, to use the file tools (docs/product/code.md#when-a-model-answers-with-code).
 */
export function wantsFileNudge(text: string, items: readonly AgentItem[]): boolean {
  const block = /```[^\n]*\n([\s\S]*?)```/g;
  let code = 0;
  for (const m of text.matchAll(block)) code = Math.max(code, m[1].split("\n").length);
  if (code < 6) return false;
  const lastUser = items.map((it) => it.kind === "user" && !it.auto).lastIndexOf(true);
  const since = items.slice(lastUser + 1);
  if (since.some((it) => it.kind === "user" && it.auto)) return false;
  return !since.some((it) => it.kind === "tool" && it.status === "done" && toolKind(it.name) === "edit");
}

const callKey = (name: string, args: Record<string, unknown>) => `${name}\u0000${JSON.stringify(args, Object.keys(args).sort())}`;
const failedTool = (it: AgentItem) => it.kind === "tool" && (it.status === "error" || (it.exitCode !== undefined && it.exitCode !== 0));

/**
 * Earlier failures of this exact call (same tool, same arguments) in the current turn, newest last. Models
 * retry a failing command unchanged ("curl" with the network off, the same broken edit); the loop tells them
 * the second time and stops running it after that (MAX_SAME_FAILURES).
 */
export function sameFailures(items: readonly AgentItem[], name: string, args: Record<string, unknown>): Extract<AgentItem, { kind: "tool" }>[] {
  const key = callKey(name, args);
  const out: Extract<AgentItem, { kind: "tool" }>[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === "user" && !it.auto) break;
    if (it.kind === "tool" && failedTool(it) && callKey(it.name, it.args) === key) out.unshift(it);
  }
  return out;
}

export const MAX_SAME_FAILURES = 2;
export const SAME_FAILURE_NOTE =
  "[You ran this exact call before and it failed the same way. Repeating it won't change the result: read the error, change the approach, or tell the user what is blocking you.]";
export const sameFailureStop = (n: number) =>
  `Not run: this exact call already failed ${n} times in this turn. Do something different, or tell the user what is blocking you and stop.`;

export interface RunOptions {
  items: AgentItem[];
  system: string;
  model: string;
  /** Read at each step, so switching modes mid-task applies to the next call. */
  mode: () => Mode;
  contextTokens: number;
  /** The model reads images; false sends attached images as their descriptions (lib/chat/image-describe.ts). */
  vision?: boolean;
  maxSteps?: number;
  /**
   * Tool calls made for the user before any model step, shown as a step with no text; the turn ends after them. A
   * custom command with `subagent: true` starts its background helper this way (docs/product/code.md#custom-commands).
   */
  start?: AgentToolCall[];
  /** Extra request fields (the model's own options). */
  extra?: Record<string, unknown>;
  needsApproval: (name: string, args: Record<string, unknown>) => boolean;
  /** For one subagent's `task` call: a signal that stops it and what it started, and nothing else (`session.stop-subagent`). `done` when it ended. */
  subagentStop?: (toolId: string) => { signal: AbortSignal; done: () => void };
  /** The calls whose answer holds for that call only, so "Always" isn't offered. */
  onceOnly?: (name: string, args: Record<string, unknown>) => boolean;
  approve: (item: Extract<AgentItem, { kind: "tool" }>) => Promise<"once" | "always" | "deny">;
  /**
   * Asked before a call that needs approval goes to the user (plugins' `permission` point, host.ts): `deny` refuses it
   * without asking, `note` is shown with the question. It can't allow anything.
   */
  permission?: (name: string, args: Record<string, unknown>) => Promise<{ deny?: string; note?: string } | null>;
  /** Fields over a step's request defaults (plugins' `modelRequest` point, host.ts): temperature, top_p, max_tokens. */
  requestFields?: (step: { step: number; tools: string[]; messages: number }) => Promise<Record<string, number>>;
  /** `project`: another project id to run it in (an editing subagent's worktree); default the session's. */
  exec: (name: string, args: Record<string, unknown>, callId: string, project?: string) => Promise<ToolRunResult>;
  onTodos: (todos: Todo[]) => void;
  complete: (body: Record<string, unknown>, handlers: StreamHandlers, signal: AbortSignal) => Promise<void>;
  update: (items: AgentItem[]) => void;
  signal: AbortSignal;
  /** Read at each step: computer access on (docs/product/code.md#computer-access) adds the computer tools. */
  computer?: () => boolean;
  /** Read at each step: screen control on in the desktop app adds the screen tools, with computer access on. */
  screen?: () => boolean;
  /** The project has skills: the skill tool is offered (docs/product/code.md#skills-and-slash-commands). */
  skills?: boolean;
  /** The project has references: the reference tool is offered, to subagents too (docs/product/code.md#references). */
  references?: boolean;
  /** web_search and fetch_url offered (default on; Settings → Code). */
  web?: boolean;
  /** Tools from the user's MCP servers (docs/product/code.md#mcp-servers); plan mode gets the read-only ones. */
  mcp?: readonly McpToolInfo[];
  /** With Code mode on, the MCP servers whose tools are still sent as tools; the others are reached from run_script (lib/agent/mcp-script.ts). */
  mcpDirect?: readonly string[];
  /** A fixed tool list instead of the mode's (a subagent's). Calls to tools not offered never run. */
  tools?: ToolSpec[];
  /** Tools never offered to the model (a team's managed policy turned them off; host.ts). */
  hidden?: (name: string) => boolean;
  /**
   * Lets `task` calls run subagents (`runSubagent`): read-only with `system`; with `edit`, in a worktree of their own
   * that `worktree` makes and ends (docs/product/code.md#subagents-that-edit). Without `worktree` they only read.
   */
  subagent?: {
    system: string;
    editSystem?: string;
    maxSteps?: number;
    /** The subagents `task` may start (agents.ts); the built-ins when unset. */
    agents?: readonly AgentDef[];
    /**
     * One agent's settings over the session's (its model, extra fields, price, rules as `blocked`), or why it may not be
     * started (a `task(...)` deny rule, a model that isn't there). Asked before the user is. `parents`: the subagents it
     * would run under, outermost first; none of them may be allowed less than it.
     */
    configure?: (agent: AgentDef, parents: readonly AgentDef[]) => Partial<RunOptions> | string;
    /** The subagents this run is inside of, outermost first; unset for the main agent. */
    parents?: readonly { id: string; agent: AgentDef }[];
    /** The limits shared by every subagent of the message (subagent-tree.ts); a fresh default one when unset. */
    tree?: SubagentTree;
    worktree?: {
      /** `branch`: an earlier editing subagent's branch, checked out again to continue its work. */
      open: (branch?: string) => Promise<{ project: string; branch: string }>;
      done: (project: string, message: string) => Promise<{ branch: string; baseBranch: string; files: string[] }>;
    };
  };
  /** The model runs on this computer: checkpoints are written between steps, from the prompt it has already read. */
  local?: boolean;
  /** Fold the work into a checkpoint when the context nears the window (lib/agent/compaction.ts). */
  compact?: boolean;
  /** Messages the user sent while this turn runs, taken (and cleared) before each step (docs/product/code.md#steering). */
  inbox?: () => AgentItem[];
  /** Background commands that ended since the last call, one line each (desktop code:background-ended). */
  notices?: () => Promise<string[]>;
  /** Why a call may not run at all (a deny rule, docs/product/code.md#permission-rules), or null. Checked before asking. */
  blocked?: (name: string, args: Record<string, unknown>) => string | null;
  /**
   * Starts a `task` call with background: true apart from this turn (docs/product/code.md#subagents-in-the-background):
   * the agent host keeps it running after the turn and reports its end through `notices`. Returns why it can't start, or null.
   */
  background?: (job: BackgroundJob) => string | null;
  /** Code mode (Settings → Code, docs/product/code.md#code-mode): runs a script of tool calls. Only the agent host has the engine. */
  runScript?: RunScript;
  /** The agent's browser tools (docs/product/code.md#the-agent-browser): only where the desktop app runs them. */
  browser?: boolean | BrowserHas;
  /** Read at each step: the user's own browser is paired (the extension, docs/product/browser-extension.md), so its tools are offered. */
  userBrowser?: () => boolean;
  /** The team tools (docs/product/code.md#sessions-that-work-together): a session's full set, or a helper's. */
  team?: "full" | "helper";
  /** The session tools (rename, and the worktree tools where the desktop app keeps worktrees; docs/product/code.md#session-and-worktree-tools). */
  session?: "rename" | "worktrees";
  /** What the user's providers can make: offers generate_image / generate_video (docs/product/code.md#pictures-and-videos). */
  media?: readonly MediaKind[];
  /** The model's list price, for each step's `cost` (usage limits and stats). */
  pricing?: ModelPricing;
  /**
   * Checked before every model call (docs/product/code.md#usage-limits): why the turn must stop now (a usage cap is
   * reached), or null. Subagents share it, so their steps count against the session too.
   */
  limit?: () => string | null;
  /** Told the tokens of each step (a subagent's, for its tree's shared cap). */
  spend?: (tokens: number) => void;
}

/** Runs one Code-mode script (lib/agent/script.ts); the desktop agent host supplies it through `HostEnv.runScript`. */
export type RunScript = (source: string, o: { tools: readonly string[]; mcp?: readonly ScriptMcpTool[]; call: ScriptCall; signal: AbortSignal }) => Promise<ScriptResult>;

/** A subagent the agent host runs in the background; `run` is the subagent itself, under the host's own signal. */
export interface BackgroundJob {
  toolId: string;
  callId: string;
  description: string;
  /** The task item's subagent (its id and agent); the branch an editing one ends on is added to it. */
  subagent?: { id: string; agent: string; branch?: string; parent?: string };
  run: (signal: AbortSignal, onItems: (items: AgentItem[]) => void) => Promise<SubagentResult>;
}

export type RunEnd = "done" | "plan" | "stopped" | "steps" | "error" | "limit";

function validTodos(v: unknown): Todo[] | null {
  if (!Array.isArray(v)) return null;
  const out: Todo[] = [];
  for (const t of v.slice(0, 30)) {
    if (!t || typeof t !== "object") return null;
    const { content, status } = t as Record<string, unknown>;
    if (typeof content !== "string" || !["pending", "in_progress", "completed"].includes(String(status))) return null;
    out.push({
      content: content.slice(0, 200),
      status: status as Todo["status"],
    });
  }
  return out;
}

/** A provider's or server's error for a prompt longer than the model's context window (each words it its own way). */
export const contextOverflow = (e: unknown): boolean =>
  /context(?:[ _-]length| window| size)|maximum context|prompt is too long|too many (?:input )?tokens|input is too long|exceeds? the (?:available |maximum )?context|reduce the length of the (?:messages|input)/i.test(
    e instanceof Error ? e.message : String(e),
  );

/** How many times one step is sent again after its reply was cut off (on top of the API client's own waits). */
export const MAX_STEP_RETRIES = 3;

/** Asked after a reply was cut off mid-way (`StreamCut`): the partial reply stays, and the model goes on from it. */
export const CONTINUE_NOTE =
  "(Sent by NeuralGTR Code, not the user.) The connection dropped while you were writing, so your reply above stops mid-way. Continue exactly where it stopped, without repeating what is already written.";

/** What the app says when the step limit is reached: one more reply, with tool calls off, to hand over. */
export const STEP_LIMIT_NOTE = (n: number) =>
  `(Sent by NeuralGTR Code, not the user.) You have used all ${n} steps for this message, so tools are off now. Without calling tools, tell the user briefly: what is done, what is left, and what to do next (they can send a message to let you continue).`;

/**
 * What the app tells the agent when background commands or subagents it started have ended, so it needn't poll. Only a
 * command has output to read: told that after a subagent's report, models called read_background on it (probe 2026-11-26).
 */
export const backgroundNote = (lines: readonly string[]) =>
  `(Sent by NeuralGTR Code, not the user.) ${lines.join(" ")}${lines.some((l) => l.startsWith("Background command")) ? " Read the output with read_background if you need it." : ""}`;

/** Tools whose output is a page of something the model can already read in parts: never cut and saved again. */
const PAGED = new Set(["read_output", "read_file"]);
/**
 * Calls that only read and keep no state between calls, so several in one reply can run at the same time. Not the
 * agent's browser (one page, in order), MCP tools (a server may not take calls at once) or anything that edits or runs.
 */
const PARALLEL_READS = new Set(["read_file", "read_files", "outline", "list_dir", "glob", "grep", "git_status", "git_diff", "git_log", "git_blame", "web_search", "fetch_url", "reference", "search_sessions", "skill"]);
const MAX_PARALLEL_READS = 8;
/** Tools a script can't call: the ones that end the turn, ask the user, keep the task list, start subagents or work with other sessions, and itself. */
const NOT_IN_SCRIPTS = new Set(["run_script", "task", "ask_user", "request_secret", "propose_plan", "update_todos", "read_output", "start_helper", "wait_for_sessions", "merge_helper", "message_session"]);

export async function runAgent(o: RunOptions): Promise<{ items: AgentItem[]; end: RunEnd }> {
  if (o.subagent && !o.subagent.tree) o = { ...o, subagent: { ...o.subagent, tree: subagentTree() } };
  let items = [...o.items];
  // A checkpoint being written in the background (lib/agent/compaction.ts); the turn ends only after it settles.
  let compacting: Promise<void> | null = null;
  const set = (next: AgentItem[]) => {
    items = next;
    o.update(items);
  };
  const patch = (id: string, change: Partial<AgentItem>) => set(items.map((it) => (it.id === id ? ({ ...it, ...change } as AgentItem) : it)));
  const maxSteps = o.maxSteps ?? 60;

  /** The session as the next request sends it, before fitting; and the tools' own descriptions, which go with it. */
  const outgoing = () => toMessages(items, o.system, o.vision, pictureLimit(o.model));
  const toolChars = (tools: ToolSpec[] | null) => (tools ? JSON.stringify(tools).length : 0);
  const startCheckpoint = () => {
    // A model on this computer is asked inside the conversation it has already read (compaction.ts).
    const c = startCompaction(items, {
      ...o,
      contextTokens: windowOf(o.model, o.contextTokens),
      ...(o.local ? { history: { messages: fitMessages(outgoing(), messageBudget(o.model, o.contextTokens, toolChars(lastTools))), tools: lastTools ?? undefined } } : {}),
    });
    set([...items.slice(0, c.point), c.item, ...items.slice(c.point)]);
    compacting = c.result.then((change) => {
      // Null: stopped, so the unfinished checkpoint is taken out.
      if (change) patch(c.item.id, change);
      else set(items.filter((it) => it.id !== c.item.id));
      compacting = null;
    });
  };
  /** Adds what the user sent mid-turn; true when there was something. */
  const takeInbox = () => {
    const sent = o.inbox?.() ?? [];
    if (sent.length) set([...items, ...sent]);
    return sent.length > 0;
  };
  const takeNotices = async () => {
    const lines = o.notices ? await o.notices().catch(() => [] as string[]) : [];
    if (lines.length) set([...items, { kind: "user", id: newId(), text: backgroundNote(lines), at: Date.now(), auto: "background" }]);
  };

  let steps = 0;
  /** The tools of the latest step, kept on the step-limit reply so the prompt's cached prefix still matches. */
  let lastTools: ToolSpec[] | null = null;
  /**
   * One model call: streams the reply into a new assistant item. Null when it failed or was stopped (`end` says which).
   * `final` is the step-limit reply: tools stay listed with tool choice off, and any call the model makes anyway is dropped.
   */
  /**
   * `retries`: what this step already went through (shown under its reply). `cut`: the reply this call continues, after
   * it was cut off mid-way (`StreamCut`): on success the two are joined into one reply and the continue note dropped.
   */
  const step = async (
    tools: ToolSpec[] | null,
    final = false,
    /** How many times this step was too long for the model's window so far: each further try sends less (fit.ts). */
    overflows = 0,
    retries: string[] = [],
    /** How many times this step was cut off so far (MAX_STEP_RETRIES). */
    tries = 0,
    cut?: { reply: Extract<AgentItem, { kind: "assistant" }>; noteId: string },
  ): Promise<{ text: string; calls: AgentToolCall[] } | { end: RunEnd }> => {
    const messages = fitMessages(outgoing(), messageBudget(o.model, o.contextTokens, toolChars(tools), overflows));
    const sentChars = messageChars(messages) + toolChars(tools);
    const tuned = o.requestFields ? await o.requestFields({ step: ++steps, tools: (tools ?? []).map((t) => t.function.name), messages: messages.length }).catch(() => ({})) : {};
    const reply: Extract<AgentItem, { kind: "assistant" }> = {
      kind: "assistant",
      id: newId(),
      text: "",
      calls: [],
      at: Date.now(),
      streaming: true,
      model: o.model,
    };
    set([...items, reply]);
    let calls: AgentToolCall[] = [];
    let text = "";
    let reasoning = "";
    let usage: Extract<AgentItem, { kind: "assistant" }>["usage"];
    let cost: number | undefined;
    let drafting: { name: string; path?: string; chars: number } | undefined;
    try {
      let last = 0;
      const flush = (force = false) => {
        if (!force && Date.now() - last < 50) return;
        last = Date.now();
        patch(reply.id, { text, reasoning: reasoning || undefined, drafting });
      };
      await o.complete(
        {
          model: o.model,
          messages,
          ...(tools ? { tools } : {}),
          ...(final && tools ? { tool_choice: "none" } : {}),
          temperature: 0.2,
          max_tokens: replyTokens(windowOf(o.model, o.contextTokens)),
          // Edits copy text from the file exactly (old_string), and llama.cpp's DRY repeat penalty
          // pushes the model off text already in the context, so copies came out wrong ("getpublisedPosts").
          // Off for every step, as for canvas edits (use-chat.ts); external providers drop the field.
          dry_multiplier: 0,
          // A plugin's tuning, then the model's own options (Settings → Models), which are the more specific choice.
          ...tuned,
          ...o.extra,
        },
        {
          onDelta: (t) => {
            text += t;
            flush();
          },
          onReasoning: (t) => {
            reasoning += t;
            flush();
          },
          onToolCallDelta: (partial) => {
            const c = partial.at(-1);
            if (!c) return;
            drafting = { name: c.name, path: draftPath(c.arguments), chars: c.arguments.length };
            flush();
          },
          onProgress: (reading) => patch(reply.id, { reading }),
          // Waiting to try again (lib/chat/api-client.ts#retries): said in place of the stage line, and kept.
          onRetry: (note) => {
            if (note) retries = [...retries, note.replace(/ Trying again in .*$| It goes on when .*$/, "")];
            patch(reply.id, { retry: note ?? undefined, retries: retries.length ? retries : undefined });
          },
          keepPartial: true,
          // The connection dropped mid-reply and the step is sent again: start the reply over.
          onRestart: () => {
            text = "";
            reasoning = "";
            drafting = undefined;
            flush(true);
          },
          onFinish: (_reason, u, toolCalls) => {
            if (u) learnDensity(o.model, sentChars, u.prompt_tokens);
            if (u) o.spend?.(u.prompt_tokens + u.completion_tokens);
            if (u) usage = { input: u.prompt_tokens, output: u.completion_tokens, ...(u.prompt_tokens_details?.cached_tokens ? { cached: u.prompt_tokens_details.cached_tokens } : {}) };
            if (u && o.pricing) cost = replyCost(u.prompt_tokens, u.completion_tokens, o.pricing, u.prompt_tokens_details?.cached_tokens);
            calls = toolCalls.map((c) => ({
              id: c.id,
              name: c.name,
              arguments: c.arguments,
            }));
          },
        },
        o.signal,
      );
    } catch (e) {
      const cutWhile = drafting;
      patch(reply.id, { streaming: false, drafting: undefined, retry: undefined, reading: undefined });
      if (o.signal.aborted) return { end: "stopped" };
      // Cut off after it started (docs/product/code.md#retries): text so far is kept and the model continues it; a
      // tool call half written (its JSON can't be continued) or only reasoning means the step is sent again.
      if (e instanceof StreamCut && tries < MAX_STEP_RETRIES) {
        if (text.trim() && !cutWhile) {
          const kept = { ...reply, text, reasoning: reasoning || undefined, streaming: false, retries: [...retries, `${e.note} Kept what came and asked it to go on.`] };
          const note: AgentItem = { kind: "user", id: newId(), text: CONTINUE_NOTE, at: Date.now(), auto: "continue" };
          set([...items.map((it) => (it.id === reply.id ? kept : it)), note]);
          return step(tools, final, overflows, [], tries + 1, { reply: kept, noteId: note.id });
        }
        set(items.filter((it) => it.id !== reply.id));
        return step(tools, final, overflows, [...retries, `${e.note} Sent it again.`], tries + 1, cut);
      }
      // The server takes fewer pictures, or a smaller request, than was sent: send it again with fewer, down to none.
      const fewer = !text && !calls.length && !contextOverflow(e) ? tighter(e, sentPictures(items.filter((it) => it.id !== reply.id), o.vision, pictureLimit(o.model))) : null;
      if (fewer) {
        learnLimit(o.model, fewer);
        set(items.filter((it) => it.id !== reply.id));
        return step(tools, final, overflows, [...retries, "The model's server takes fewer pictures at once: sent it again without the oldest ones."], tries, cut);
      }
      // The model's window couldn't hold the prompt (sizes are estimates, and a provider's limit can be lower than its
      // listing): learn from what the error says, fold the history into a checkpoint, and send it again, fitted tighter
      // each time, so a long session goes on instead of stopping.
      const tooLong = !text && !calls.length && contextOverflow(e);
      if (tooLong && overflows < MAX_OVERFLOWS) {
        learnOverflow(o.model, sentChars, o.contextTokens, e);
        set(items.filter((it) => it.id !== reply.id));
        if (!overflows && !compacting && canCompact(items)) startCheckpoint();
        while (compacting) await compacting;
        if (o.signal.aborted) return { end: "stopped" };
        return step(tools, final, overflows + 1, overflows ? retries : [...retries, "The prompt was longer than the model's window: shortened the earlier work and sent it again."], tries, cut);
      }
      const say = translator("code");
      set([
        ...items,
        {
          kind: "error",
          id: newId(),
          text: tooLong ? say("compaction.tooLong") : e instanceof Error ? e.message : String(e),
          ...(e instanceof LimitReached ? { limit: true as const } : {}),
        },
      ]);
      return { end: "error" };
    }
    // Repaired where the schema makes it unambiguous (lib/tools/repair.ts), and sent back that way, so the
    // history the model and the server see has valid calls.
    calls = final
      ? []
      : calls.map((c) => {
          const r = tools ? repairToolCall(c, tools) : null;
          return r?.ok ? { ...c, name: r.name, arguments: r.json } : c;
        });
    if (cut) {
      // The continuation joins the reply it continues: one assistant message, as if it had never been cut.
      const a = cut.reply;
      const joined: Extract<AgentItem, { kind: "assistant" }> = {
        ...a,
        text: a.text + text,
        reasoning: [a.reasoning, reasoning].filter(Boolean).join("\n") || undefined,
        calls,
        usage: a.usage && usage ? { input: a.usage.input + usage.input, output: a.usage.output + usage.output, cached: (a.usage.cached ?? 0) + (usage.cached ?? 0) || undefined } : (usage ?? a.usage),
        cost: a.cost !== undefined || cost !== undefined ? (a.cost ?? 0) + (cost ?? 0) : undefined,
        retries: [...(a.retries ?? []), ...retries],
      };
      set(items.filter((it) => it.id !== cut.noteId && it.id !== reply.id).map((it) => (it.id === a.id ? joined : it)));
      return { text: joined.text, calls };
    }
    patch(reply.id, {
      text,
      reasoning: reasoning || undefined,
      calls,
      streaming: false,
      drafting: undefined,
      retry: undefined,
      reading: undefined,
      usage,
      cost,
      retries: retries.length ? retries : undefined,
    });
    return { text, calls };
  };

  type ToolItem = Extract<AgentItem, { kind: "tool" }>;
  /** Where a call shows: in the session's items, or under a run_script call (lib/agent/script.ts). */
  interface Place {
    add: (t: ToolItem) => void;
    patch: (id: string, change: Partial<ToolItem>) => void;
    /** Earlier calls, for the same-failure stop. */
    history: () => readonly AgentItem[];
    /** Asks the user about this call (the pending approval is on the item the user sees). */
    ask: (t: ToolItem) => Promise<"once" | "always" | "deny">;
  }
  const mainPlace: Place = {
    add: (t) => set([...items, t]),
    patch: (id, change) => patch(id, change),
    history: () => items,
    ask: (t) => o.approve(t),
  };

  /** A tool call the loop doesn't handle itself: deny rules, the same-failure stop, the user's OK when needed, then exec. */
  const callTool = async (tool: ToolItem, place: Place): Promise<ToolItem> => {
    const { name, args } = tool;
    let now = tool;
    const add = (t: ToolItem) => place.add((now = t));
    const update = (change: Partial<ToolItem>) => {
      now = { ...now, ...change };
      place.patch(tool.id, change);
    };
    const refusal = o.blocked?.(name, args);
    if (refusal) {
      add({ ...tool, status: "error", output: refusal });
      return now;
    }
    const before = sameFailures(place.history(), name, args);
    if (before.length >= MAX_SAME_FAILURES) {
      add({ ...tool, status: "error", output: sameFailureStop(before.length) });
      return now;
    }
    if (o.needsApproval(name, args)) {
      const said = o.permission ? await o.permission(name, args).catch(() => null) : null;
      if (said?.deny) {
        add({ ...tool, status: "error", output: said.deny });
        return now;
      }
      const waiting: ToolItem = { ...tool, status: "waiting", ...(said?.note ? { notice: said.note } : {}), ...(o.onceOnly?.(name, args) ? { onceOnly: true } : {}) };
      add(waiting);
      const answer = await place.ask(waiting);
      if (o.signal.aborted) {
        update({ status: "stopped" });
        return now;
      }
      if (answer === "deny") {
        update({ status: "denied", output: "Declined." });
        return now;
      }
      update({ status: "running" });
    } else add(tool);
    try {
      const r = await o.exec(name, args, tool.callId);
      const again = before.length > 0 && r.exitCode !== undefined && r.exitCode !== 0 && before.at(-1)?.output === r.output;
      // A long result: its head and tail for the model, the whole of it saved for read_output.
      const kept = PAGED.has(name) ? { output: r.output } : await keepWhole(r.output, newId, CODE_OUTPUT_CHARS, CODE_OUTPUT_LINES);
      update({
        status: o.signal.aborted ? "stopped" : "done",
        output: again ? `${kept.output}\n${SAME_FAILURE_NOTE}` : kept.output,
        ...(kept.outputId ? { outputId: kept.outputId } : {}),
        edit: r.edit,
        ...(r.edits ? { edits: r.edits } : {}),
        exitCode: r.exitCode,
        image: r.image,
        ...(r.artifact ? { artifact: r.artifact } : {}),
        ...(r.app ? { app: r.app } : {}),
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const again = before.length > 0 && before.at(-1)?.output === message;
      update({ status: o.signal.aborted ? "stopped" : "error", output: again ? `${message}\n${SAME_FAILURE_NOTE}` : message });
    }
    return now;
  };

  /**
   * Code mode (docs/product/code.md#code-mode): runs the script, each tools.* call a call of its own under the
   * run_script item, through callTool (so deny rules and approvals apply per call).
   */
  const runScriptCall = async (tool: ToolItem, offered: ToolSpec[], mcp: readonly ScriptMcpTool[]): Promise<void> => {
    const source = String(tool.args.script ?? "").trim();
    if (!source) return set([...items, { ...tool, status: "error", output: "script is required: the body of an async function that calls await tools.<name>({ ... })." }]);
    const script = o.runScript;
    if (!script) return set([...items, { ...tool, status: "error", output: "Code mode isn't available here." }]);
    const names = offered.map((t) => t.function.name).filter((n) => !NOT_IN_SCRIPTS.has(n));
    set([...items, { ...tool, sub: [] }]);
    let sub: AgentItem[] = [];
    const setSub = (next: AgentItem[]) => {
      sub = next;
      patch(tool.id, { sub });
    };
    let k = 0;
    const place: Place = {
      add: (t) => setSub([...sub, t]),
      patch: (id, change) => setSub(sub.map((it) => (it.id === id ? ({ ...it, ...change } as AgentItem) : it))),
      history: () => sub,
      // The approval row shows on the run_script card, asking about this one call.
      ask: async (t) => {
        patch(tool.id, { status: "waiting" });
        const answer = await o.approve({ ...t, id: tool.id });
        patch(tool.id, { status: "running" });
        return answer;
      },
    };
    const call = async (name: string, args: Record<string, unknown>) => {
      const fixed = repairToolCall({ name, arguments: JSON.stringify(args) }, offered);
      const inner: ToolItem = { kind: "tool", id: newId(), callId: `${tool.callId}:${++k}`, name, args: fixed.ok ? fixed.args : args, status: "running", output: "" };
      if (!fixed.ok) {
        place.add({ ...inner, status: "error", output: fixed.error });
        throw new Error(fixed.error);
      }
      const done = await callTool(inner, place);
      if (done.status === "done") return done.image ? `${done.output}\n[A script can't see pictures. Call ${name} itself, outside run_script, to look at it.]` : done.output;
      throw new Error(done.status === "denied" ? `The user declined ${name}.` : done.output || `${name} was ${done.status}.`);
    };
    const r = await script(source, { tools: names, mcp, call, signal: o.signal }).catch((e: unknown) => ({ ok: false, output: `The script engine failed to start: ${e instanceof Error ? e.message : String(e)}` }));
    const edits = sub.flatMap((it) => (it.kind === "tool" ? toolEdits(it) : []));
    patch(tool.id, { status: o.signal.aborted ? "stopped" : r.ok ? "done" : "error", output: r.output, ...(edits.length ? { edits } : {}) });
  };

  const drive = async (): Promise<RunEnd> => {
    for (let n = 0; n < maxSteps; n++) {
      if (o.signal.aborted) return "stopped";
      takeInbox();
      await takeNotices();
      // Near the window: start a checkpoint in the background; past the limit, this step waits for it. A model on this
      // computer has one GPU for both, so there it is written between two steps, at the limit.
      if (o.compact) {
        const size = () => {
          const fixed = toolChars(lastTools) + o.system.length;
          const chars = messageChars(outgoing()) + toolChars(lastTools);
          return { chars, fresh: chars - fixed };
        };
        const at = { window: windowOf(o.model, o.contextTokens), perToken: charsPerToken(o.model) };
        if (!compacting && shouldCompact(items, size(), at, !o.local)) startCheckpoint();
        if (compacting && size().chars > compactAtChars(at.window, at.perToken)) await compacting;
        if (o.signal.aborted) return "stopped";
      }
      // A usage cap reached (docs/product/code.md#usage-limits): stop between steps, saying which and what to do.
      const over = o.limit?.();
      if (over) {
        set([...items, { kind: "error", id: newId(), text: over }]);
        return "limit";
      }
      const mode = o.mode();
      const base = o.tools ?? toolsFor(mode, { computer: o.computer?.(), screen: o.screen?.(), skills: o.skills, references: o.references, web: o.web, subagents: !!o.subagent, mcp: o.mcp, codeMode: !!o.runScript, browser: o.browser, userBrowser: o.userBrowser?.(), team: o.team, session: o.session, media: o.media });
      // read_output once a result was cut and saved in this session.
      const offered =
        items.some((it) => it.kind === "tool" && it.outputId) && !base.some((t) => isOutputTool(t.function.name))
          ? [...base, READ_OUTPUT_TOOL as unknown as ToolSpec]
          : base;
      const tools = o.hidden ? offered.filter((t) => !o.hidden!(t.function.name)) : offered;
      // Code mode: MCP tools move into run_script instead of each going with every request (lib/agent/mcp-script.ts).
      const { sent, scripted } = o.runScript ? splitForScript(tools, o.mcp ?? [], o.mcpDirect ?? []) : { sent: tools, scripted: [] };
      lastTools = sent;
      const starting = n === 0 && !!o.start?.length;
      if (starting) set([...items, { kind: "assistant", id: newId(), text: "", calls: o.start!, at: Date.now() }]);
      const r = starting ? { text: "", calls: o.start! } : await step(sent);
      if ("end" in r) return r.end;
      const { text, calls } = r;
      if (!calls.length) {
        // The user sent something while this reply was written: answer it in the same turn.
        if (takeInbox()) continue;
        // Subagents (a fixed tool list) only read: no nudge to write files.
        if (!o.tools && mode !== "plan" && wantsFileNudge(text, items)) {
          set([...items, { kind: "user", id: newId(), text: FILE_NUDGE, at: Date.now(), auto: "file-nudge" }]);
          continue;
        }
        // Nothing at all came back to the user's message: said, or the turn would just end without a word.
        if (n === 0 && !text.trim()) {
          set([...items, { kind: "error", id: newId(), text: translator("chat")("sideQuestionPanel.empty") }]);
          return "error";
        }
        return "done";
      }

      // Subagents run alongside the other calls of the reply; the next model call waits for all of them.
      const subagents: Promise<void>[] = [];
      // Reads that need no OK run at the same time (docs/product/code.md#tools); any other call waits for them first,
      // so an edit or command always sees the reads before it in the reply done, in order.
      const reads: Promise<unknown>[] = [];
      for (const call of calls) {
        const fixed = repairToolCall(call, tools);
        const args = fixed.ok ? fixed.args : {};
        const tool: Extract<AgentItem, { kind: "tool" }> = {
          kind: "tool",
          id: newId(),
          callId: call.id,
          name: call.name,
          args,
          status: "running",
          output: "",
        };
        if (fixed.ok && !o.signal.aborted && PARALLEL_READS.has(call.name) && !o.needsApproval(call.name, args)) {
          if (reads.length >= MAX_PARALLEL_READS) await Promise.all(reads.splice(0));
          reads.push(callTool(tool, mainPlace));
          continue;
        }
        await Promise.all(reads.splice(0));
        if (o.signal.aborted) {
          set([...items, { ...tool, status: "stopped" }]);
          continue;
        }
        // Not JSON, or a tool the model wasn't offered (an edit in plan mode, a command from a subagent): never runs.
        if (!fixed.ok) {
          set([...items, { ...tool, status: "error", output: fixed.error }]);
          continue;
        }
        if (call.name === "task") {
          const found = taskRun(o, args, items, mode);
          if (typeof found === "string") {
            set([...items, { ...tool, status: "error", output: found }]);
            continue;
          }
          const run = found;
          // The arguments as they run: the agent's own edit setting decides, so the question and the rules see it.
          const norm = { ...args, agent: run.agent.name, edit: !!run.agent.edit };
          const parent = o.subagent?.parents?.at(-1)?.id;
          const meta = { id: run.id, agent: run.agent.name, ...(run.branch ? { branch: run.branch } : {}), ...(parent ? { parent } : {}) };
          tool.args = norm;
          // One that edits is asked about first (its worktree and the commit on its branch); one that reads isn't.
          if (norm.edit && o.needsApproval(call.name, norm)) {
            set([...items, { ...tool, status: "waiting", subagent: meta }]);
            const answer = await o.approve({ ...tool, status: "waiting", subagent: meta });
            if (o.signal.aborted) {
              patch(tool.id, { status: "stopped" });
              continue;
            }
            if (answer === "deny") {
              patch(tool.id, { status: "denied", output: "Declined." });
              continue;
            }
            patch(tool.id, { status: "running", sub: [] });
          } else set([...items, { ...tool, sub: [], subagent: meta }]);
          // Its place in the tree is taken here, with no await before it runs: others may have started while the user was asked.
          const full = o.subagent!.tree!.start();
          if (full) {
            patch(tool.id, { status: "error", output: full, sub: undefined });
            continue;
          }
          if (args.background === true) {
            const description = String(args.description ?? args.prompt ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
            const refusal = o.background
              ? o.background({ toolId: tool.id, callId: call.id, description, subagent: meta, run: (signal, onItems) => runSubagent({ ...o, signal }, norm, call.id, onItems, run) })
              : NO_BACKGROUND_SUBAGENT;
            patch(tool.id, refusal ? { status: "error", output: refusal, sub: undefined } : { status: "done", output: BACKGROUND_STARTED, background: { status: "running" } });
            continue;
          }
          const own = o.subagentStop?.(tool.id);
          const signal = own ? AbortSignal.any([o.signal, own.signal]) : o.signal;
          subagents.push(
            runSubagent({ ...o, signal }, norm, call.id, (sub) => patch(tool.id, { sub }), run)
              .then((r) =>
                patch(tool.id, {
                  status: signal.aborted ? "stopped" : r.ok ? "done" : "error",
                  output: own?.signal.aborted && !o.signal.aborted ? `${SUBAGENT_STOPPED}\n\n${r.output}` : r.output,
                  ...(r.branch ? { subagent: { ...meta, branch: r.branch } } : {}),
                }),
              )
              .finally(() => own?.done()),
          );
          continue;
        }
        if (call.name === "update_todos") {
          const todos = validTodos(args.todos);
          if (todos) o.onTodos(todos);
          set([
            ...items,
            {
              ...tool,
              status: todos ? "done" : "error",
              output: todos ? "Task list updated." : "todos must be a list of {content, status}.",
            },
          ]);
          continue;
        }
        if (isOutputTool(call.name)) {
          const out = await runOutputTool(args);
          set([...items, { ...tool, status: out.ok ? "done" : "error", output: out.output }]);
          continue;
        }
        if (call.name === "ask_user") {
          const question = String(args.question ?? "").trim();
          if (!question) {
            set([...items, { ...tool, status: "error", output: "question is required." }]);
            continue;
          }
          set([...items, { ...tool, status: "done", output: "The question is shown to the user. Their answer comes as the next message." }]);
          return "done";
        }
        if (call.name === "propose_plan") {
          const plan = String(args.plan ?? "").trim();
          set([
            ...items,
            {
              ...tool,
              status: "done",
              output: "The plan is shown to the user. Wait for their answer.",
            },
            { kind: "plan", id: newId(), plan, status: "proposed" },
          ]);
          return "plan";
        }
        if (call.name === "run_script") {
          await runScriptCall(tool, tools, scripted);
          continue;
        }
        await callTool(tool, mainPlace);
      }
      await Promise.all(reads);
      await Promise.all(subagents);
      if (starting) return o.signal.aborted ? "stopped" : "done";
    }
    // Out of steps: one more reply with tool calls off, so the user hears where it stands instead of a bare stop.
    if (!o.signal.aborted) {
      set([...items, { kind: "user", id: newId(), text: STEP_LIMIT_NOTE(maxSteps), at: Date.now(), auto: "step-limit" }]);
      const r = await step(lastTools, true);
      if ("end" in r && r.end === "stopped") return "stopped";
    }
    set([
      ...items,
      {
        kind: "error",
        id: newId(),
        text: `Stopped after ${maxSteps} steps. Send a message to let it continue.`,
      },
    ]);
    return "steps";
  };

  const end = await drive();
  // A checkpoint still being written belongs to this session: wait for it (a stop ends it at once).
  while (compacting) await compacting;
  return { items, end };
}

/** A `task` call worked out: which agent runs, its id, what it did before (when resumed) and its settings. */
export interface SubagentRun {
  agent: AgentDef;
  id: string;
  /** A resumed subagent's earlier steps (every earlier call with its id, in order); empty for a new one. */
  prior: AgentItem[];
  /** A resumed editing subagent's branch. */
  branch?: string;
  overrides: Partial<RunOptions>;
}

export type SubagentResult = { ok: boolean; output: string; branch?: string };

/**
 * Which subagent a `task` call starts, or why it can't: `resume` continues an earlier one (same agent, its steps so
 * far), `agent` names one (agents.ts), and without either it is `explore`, or `edit` with edit: true. Rules (deny rules,
 * `task(...)` rules, the agent's model) are checked here, before anyone is asked.
 */
export function taskRun(o: RunOptions, args: Record<string, unknown>, items: readonly AgentItem[], mode: Mode): SubagentRun | string {
  if (!o.subagent) return "Subagents aren't available here.";
  const full = o.subagent.tree?.full();
  if (full) return full;
  const parents = (o.subagent.parents ?? []).map((p) => p.agent);
  const list = subagentsOf(o.subagent.agents ?? BUILT_IN_AGENTS);
  const resume = typeof args.resume === "string" ? args.resume.trim() : "";
  let agent: AgentDef | undefined;
  let prior: AgentItem[] = [];
  let branch: string | undefined;
  let id = `sa-${newId().slice(0, 8)}`;
  if (resume) {
    const earlier = items.filter((it): it is Extract<AgentItem, { kind: "tool" }> => it.kind === "tool" && it.name === "task" && it.subagent?.id === resume);
    if (!earlier.length) return `No subagent has the id "${resume}". Leave resume out to start a new one.`;
    if (earlier.some((it) => it.background?.status === "running" || it.status === "running" || it.status === "waiting"))
      return `Subagent ${resume} is still working. Wait for its report, then resume it.`;
    const last = earlier.at(-1)!.subagent!;
    agent = list.find((a) => a.name === last.agent);
    if (!agent) return `Subagent ${resume} was a "${last.agent}" agent, which isn't there any more. Start a new subagent.`;
    prior = earlier.flatMap((it) => it.sub ?? []);
    branch = earlier.findLast((it) => it.subagent?.branch)?.subagent?.branch;
    id = resume;
  } else {
    const name = typeof args.agent === "string" && args.agent.trim() ? args.agent.trim().toLowerCase() : args.edit === true ? "edit" : "explore";
    if (parents.length && (args.edit === true || name === "edit")) return NESTED_NO_EDITING;
    agent = list.find((a) => a.name === name);
    if (!agent) return `There is no subagent "${name}". Subagents: ${list.map((a) => a.name).join(", ")}.`;
  }
  const norm = { ...args, agent: agent.name, edit: !!agent.edit };
  if (agent.edit) {
    if (mode === "plan") return PLAN_NO_EDITING_SUBAGENT;
    // The user approves every editing subagent, and a subagent has no way to ask.
    if (parents.length) return NESTED_NO_EDITING;
    if (!o.subagent.worktree) return NO_EDITING_SUBAGENT;
  }
  const blocked = o.blocked?.("task", norm);
  if (blocked) return blocked;
  const overrides = o.subagent.configure?.(agent, parents) ?? {};
  if (typeof overrides === "string") return overrides;
  return { agent, id, prior, branch, overrides };
}

/**
 * Runs a `task` call: a fresh agent with its own context (the main conversation isn't sent) whose last reply is the
 * report the main agent gets back. A reading one gets only the reading tools; an editing one works in its own worktree.
 * Its agent (agents.ts) adds instructions and may bring its own model, step limit and rules. It shares the session's
 * signal and tool runner; its tool calls get ids of their own under the parent call, so stopping the session stops
 * them too. Resumed, it starts from its earlier steps with the new prompt after them.
 *
 * Within the tree's depth (subagent-tree.ts) it may start subagents of its own (docs/product/code.md#subagents-of-subagents).
 * They only read, get no tool it doesn't have, and every refusal that holds for it holds for them.
 */
export async function runSubagent(
  o: RunOptions,
  args: Record<string, unknown>,
  parentCallId: string,
  onItems: (items: AgentItem[]) => void,
  run?: SubagentRun,
): Promise<SubagentResult> {
  if (!o.subagent) return { ok: false, output: "Subagents aren't available here." };
  const prompt = String(args.prompt ?? "").trim();
  if (!prompt) return { ok: false, output: "prompt is required: say what the subagent should find out." };
  const agent = run?.agent ?? (args.edit === true ? BUILT_IN_AGENTS[1] : BUILT_IN_AGENTS[0]);
  const prior = run?.prior ?? [];
  const withAgent = (system: string) => (agent.prompt ? `${system}\n\n# Your instructions (the ${agent.name} agent)\n\n${agent.prompt}` : system);
  const { subagent } = o;
  const parents = [...(subagent.parents ?? []), { id: run?.id ?? "", agent }];
  const own = parents.map((p) => p.agent);
  const deeper = !!subagent.tree && parents.length < subagent.tree.limits.depth;
  const children = deeper ? subagentsOf(subagent.agents ?? BUILT_IN_AGENTS).filter((a) => !a.edit && typeof (subagent.configure?.(a, own) ?? {}) !== "string") : [];
  const offered = (tools: ToolSpec[]) => {
    const all = children.length ? [...tools, NESTED_TASK] : tools;
    // Under another subagent: never a tool that one doesn't have.
    return o.tools ? all.filter((t) => o.tools!.some((p) => p.function.name === t.function.name)) : all;
  };
  const nesting = children.length ? `\n\n${NESTED_NOTE}\n${subagentLines(children).slice(1).join("\n")}` : "";
  const refused = (name: string, a: Record<string, unknown>) => o.blocked?.(name, a) ?? run?.overrides.blocked?.(name, a) ?? null;
  const idLine = run ? `\n\n[Subagent id: ${run.id}. To give it more work with what it knows now, call task with resume: "${run.id}".]` : "";
  const sub = (extra: Partial<RunOptions>) =>
    runAgent({
      ...o,
      items: [...prior, { kind: "user", id: newId(), text: prompt, at: Date.now() }],
      system: withAgent(subagent.system) + nesting,
      tools: offered(subagentTools({ skills: o.skills, references: o.references, web: o.web })),
      // The main turn's own: what the user sends, background endings and background starts (and a command's start
      // calls) never go to a subagent.
      subagent: children.length ? { ...subagent, agents: children, parents, worktree: undefined } : undefined,
      start: undefined,
      inbox: undefined,
      notices: undefined,
      background: undefined,
      compact: false,
      maxSteps: agent.steps ?? subagent.maxSteps ?? 30,
      needsApproval: () => false,
      approve: async () => "deny",
      exec: (name, a, callId) => o.exec(name, a, `${parentCallId}/${callId}`),
      onTodos: () => undefined,
      // Only this call's own steps are shown under it; the earlier ones are under the earlier calls.
      update: (items) => onItems(items.slice(prior.length)),
      limit: () => o.limit?.() ?? subagent.tree?.over() ?? null,
      spend: subagent.tree?.spend,
      ...run?.overrides,
      blocked: refused,
      ...extra,
    });
  if (!agent.edit) {
    const r = report(await sub({}));
    return { ...r, output: r.output + idLine };
  }

  if (o.mode() === "plan") return { ok: false, output: PLAN_NO_EDITING_SUBAGENT };
  const wt = subagent.worktree;
  if (!wt) return { ok: false, output: NO_EDITING_SUBAGENT };
  let place: { project: string; branch: string };
  try {
    place = await wt.open(run?.branch);
  } catch (e) {
    return { ok: false, output: `The subagent's worktree couldn't be made: ${e instanceof Error ? e.message : String(e)}` };
  }
  const r = await sub({
    system: withAgent(subagent.editSystem ?? subagent.system) + nesting,
    tools: offered(editingSubagentTools({ skills: o.skills, references: o.references, web: o.web })),
    // It can't ask: what the session's mode would ask about (a command in Ask first, say) is refused, except edits,
    // which stay in its own worktree. Deny rules and automation limits still apply.
    blocked: (name, a) => refused(name, a) ?? (toolKind(name) !== "edit" && o.needsApproval(name, a) ? SUBAGENT_NEEDS_OK : null),
    // Its own subagents read this copy too: their calls come through here.
    exec: (name, a, callId) => o.exec(name, a, `${parentCallId}/${callId}`, place.project),
  });
  const done = report(r);
  let end: { branch: string; baseBranch: string; files: string[] };
  try {
    end = await wt.done(place.project, `Subagent: ${String(args.description ?? prompt).replace(/\s+/g, " ").trim().slice(0, 72)}`);
  } catch (e) {
    return { ok: false, output: `${done.output}\n\n[Its work couldn't be saved on ${place.branch}: ${e instanceof Error ? e.message : String(e)}]${idLine}`, branch: place.branch };
  }
  const files = end.files.length > 20 ? [...end.files.slice(0, 20), `and ${end.files.length - 20} more`] : end.files;
  const where = end.files.length
    ? `[Its changes are committed on branch ${end.branch} (from ${end.baseBranch}): ${files.join(", ")}. They aren't in the project's folder yet. See them with git diff ${end.baseBranch}...${end.branch}; merge with git merge ${end.branch}.]`
    : "[It changed no files, so there is no branch to merge.]";
  return { ok: done.ok, output: `${done.output}\n\n${where}${idLine}`, branch: end.files.length || run?.branch ? end.branch : undefined };
}

/** What the agent hears about a subagent the user stopped by itself. */
export const SUBAGENT_STOPPED = "The user stopped this subagent. Go on without it, and don't start it again unless they ask.";
const NO_BACKGROUND_SUBAGENT = "Background subagents aren't available here. Leave background off.";
const BACKGROUND_STARTED =
  "Started in the background. Go on with other work: you'll be told when it ends, with its report. Don't wait for it or check on it.";

const PLAN_NO_EDITING_SUBAGENT = "Plan mode only reads: a subagent can't edit now. Leave edit off, or propose the plan first.";
const NESTED_NO_EDITING = "Not run: a subagent can only start subagents that read. Make the change yourself if you can edit, or leave it for the main agent and say so in your report.";
const NESTED_NOTE =
  "You may hand a separate part of your task to a subagent of your own with task (it only reads, and doesn't see this conversation), and several task calls in one reply run at the same time. Only when the parts are large and independent: a quick search is faster done yourself.";
const NO_EDITING_SUBAGENT = "Subagents that edit need the desktop app. Leave edit off, or make the change yourself.";

/** Told to an editing subagent when the session's mode would ask the user about a call: it can't ask. */
export const SUBAGENT_NEEDS_OK = "Not run: this needs the user's OK, and a subagent can't ask. Leave this step for the main agent and say so in your report.";

/** The report a subagent's run comes back with: its last reply, and why it stopped early if it did. */
function report(r: { items: AgentItem[]; end: RunEnd }): { ok: boolean; output: string } {
  if (r.end === "stopped") return { ok: false, output: "Stopped." };
  const text = r.items.findLast((it): it is Extract<AgentItem, { kind: "assistant" }> => it.kind === "assistant" && !!it.text.trim())?.text.trim();
  const failure = r.items.findLast((it): it is Extract<AgentItem, { kind: "error" }> => it.kind === "error")?.text;
  if (r.end === "done" && text) return { ok: true, output: text };
  if (text) return { ok: true, output: `${text}\n\n[The subagent stopped before it finished: ${failure ?? r.end}]` };
  return { ok: false, output: `The subagent gave no report (${failure ?? r.end}).` };
}
