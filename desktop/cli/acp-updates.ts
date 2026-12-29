/**
 * A session's items as Agent Client Protocol updates (docs/product/code.md#in-your-editor-ngtr-acp): the reply and
 * its reasoning as chunks, tool calls with their status, output and diffs, the task list as a plan. It compares each
 * new state of a session with what was sent before, so the same code streams a turn and replays a saved session.
 * Pure: cli/acp.ts holds the connection.
 */

import path from "node:path";

import type { ContentBlock, SessionUpdate, ToolCall, ToolCallContent, ToolCallStatus, ToolKind } from "@agentclientprotocol/sdk";

import { usageOf } from "@/lib/agent/limits";
import { toolEdits, type AgentItem, type Todo } from "@/lib/agent/loop";
import type { CodeSession } from "@/lib/agent/protocol";
import { wouldRun } from "@/lib/agent/question";
import { describeCall, isMcpTool } from "@/lib/agent/tools";
import { visible } from "@/lib/agent/visible";

export type ToolItem = Extract<AgentItem, { kind: "tool" }>;

/** The most of one call's output an editor gets; the session keeps all of it. */
const MAX_OUTPUT = 20_000;

const KINDS: Record<string, ToolKind> = {
  read_file: "read",
  read_files: "read",
  outline: "read",
  list_dir: "read",
  git_status: "read",
  git_diff: "read",
  git_log: "read",
  git_blame: "read",
  reference: "read",
  skill: "read",
  read_background: "read",
  read_terminal: "read",
  glob: "search",
  grep: "search",
  search_sessions: "search",
  web_search: "fetch",
  fetch_url: "fetch",
  edit_file: "edit",
  multi_edit: "edit",
  write_file: "edit",
  apply_patch: "edit",
  move_file: "move",
  delete_file: "delete",
  run_command: "execute",
  start_background: "execute",
  stop_background: "execute",
  run_script: "execute",
  git_commit: "execute",
  git_branch: "execute",
  task: "think",
};

const STATUS: Record<ToolItem["status"], ToolCallStatus> = {
  waiting: "pending",
  running: "in_progress",
  done: "completed",
  error: "failed",
  denied: "failed",
  stopped: "failed",
};

/** A file's text now, or null when there is none: what a write that waits for an OK would replace. */
export type Current = (file: string) => string | null;

/** Calls shown another way: the task list as the plan, a question and a proposed plan as text. */
const SHOWN_AS = new Set(["update_todos", "propose_plan", "ask_user"]);

const text = (t: string): ContentBlock => ({ type: "text", text: t });

/** Text in a code fence longer than any run of backticks in it, so output can't close it. */
export function fenced(t: string): string {
  const longest = Math.max(2, ...[...t.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${t.replace(/\n$/, "")}\n${fence}`;
}

/** A data URL's picture as an image block, or null. */
export function imageBlock(dataUrl: string | undefined): ContentBlock | null {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl ?? "");
  return m ? { type: "image", mimeType: m[1], data: m[2] } : null;
}

/** The files a call names, as absolute paths (editors follow them); none for a path that leaves the folder's syntax. */
export function locations(root: string, it: ToolItem): { path: string; line?: number }[] {
  const named: { path: string; line?: number }[] = [];
  const add = (p: unknown, line?: unknown) => {
    if (typeof p === "string" && p && !p.includes("\0")) named.push({ path: path.resolve(root, p), ...(Number.isInteger(line) && Number(line) > 0 ? { line: Number(line) } : {}) });
  };
  for (const e of toolEdits(it)) add(e.path);
  if (!named.length) {
    if (!isMcpTool(it.name)) {
      add(it.args.path, it.args.start);
      if (Array.isArray(it.args.files)) for (const f of it.args.files) add((f as { path?: unknown } | null)?.path);
      add(it.args.to);
    }
  }
  return named.slice(0, 50);
}

const cutOutput = (t: string) => (t.length > MAX_OUTPUT ? `${t.slice(0, MAX_OUTPUT)}\n[${t.length - MAX_OUTPUT} more characters]` : t);

/** What a call has to show: its diffs, or its output, and a picture it made. */
export function toolContent(root: string, it: ToolItem, current: Current): ToolCallContent[] {
  const out: ToolCallContent[] = toolEdits(it).map((e) => ({ type: "diff", path: path.resolve(root, e.path), oldText: e.before, newText: e.after ?? "" }));
  // Waiting for an OK on an edit that hasn't happened: what it would change, from the call itself.
  if (!out.length && it.status === "waiting") out.push(...proposed(root, it, current));
  const asks = it.status === "waiting" ? wouldRun(it) : null;
  if (asks) out.push({ type: "content", content: text(fenced(cutOutput(asks))) });
  if (it.notice) out.push({ type: "content", content: text(it.notice) });
  if (it.sub?.length) {
    const steps = it.sub.filter((s): s is ToolItem => s.kind === "tool").slice(-30);
    if (steps.length) out.push({ type: "content", content: text(steps.map((s) => `- ${describeCall(s.name, s.args)}`).join("\n")) });
  }
  const done = it.background?.report ?? it.output;
  if (done && (!toolEdits(it).length || it.status !== "done")) {
    const cut = cutOutput(done);
    // A subagent's report is Markdown; everything else is a program's or a file's text.
    out.push({ type: "content", content: text(it.name === "task" ? cut : fenced(cut)) });
  }
  const image = imageBlock(it.image);
  if (image) out.push({ type: "content", content: image });
  return out;
}

/** The change an edit that waits for an OK would make, as far as the call says it. */
function proposed(root: string, it: ToolItem, current: Current): ToolCallContent[] {
  const a = it.args;
  if (typeof a.path !== "string") return it.name === "apply_patch" && typeof a.patch === "string" ? [{ type: "content", content: text(fenced(cutOutput(visible(a.patch)))) }] : [];
  const file = path.resolve(root, a.path);
  const one = (from: unknown, to: unknown): ToolCallContent[] => (typeof from === "string" && typeof to === "string" ? [{ type: "diff", path: file, oldText: from, newText: to }] : []);
  if (it.name === "edit_file") return one(a.old_string, a.new_string);
  if (it.name === "multi_edit" && Array.isArray(a.edits)) return a.edits.flatMap((e: { old_string?: unknown; new_string?: unknown } | null) => one(e?.old_string, e?.new_string));
  if (it.name === "write_file" && typeof a.content === "string") return [{ type: "diff", path: file, oldText: current(file), newText: a.content }];
  return [];
}

/** A call as the protocol's tool call. */
export function toolCall(root: string, it: ToolItem, current: Current = () => null): ToolCall {
  const said = describeCall(it.name, it.args);
  const line = said.split("\n")[0].slice(0, 200);
  const title = line === said ? line || it.name : `${line} …`;
  return {
    toolCallId: it.id,
    title,
    kind: KINDS[it.name] ?? "other",
    status: it.background?.status === "running" ? "in_progress" : STATUS[it.status],
    content: toolContent(root, it, current),
    locations: locations(root, it),
    rawInput: it.args,
    ...(it.exitCode === undefined ? {} : { rawOutput: { exitCode: it.exitCode } }),
  };
}

const planUpdate = (todos: readonly Todo[]): SessionUpdate => ({
  sessionUpdate: "plan",
  entries: todos.map((t) => ({ content: t.content, priority: "medium", status: t.status })),
});

/** A question the agent ends its turn with: the answer is the next message. */
const question = (args: Record<string, unknown>): string => {
  const choices = Array.isArray(args.choices) ? args.choices.filter((c): c is string => typeof c === "string") : [];
  return [String(args.question ?? ""), ...choices.map((c) => `- ${c}`)].join("\n");
};

const chunk = (kind: "agent_message_chunk" | "agent_thought_chunk" | "user_message_chunk", messageId: string, content: ContentBlock): SessionUpdate => ({ sessionUpdate: kind, messageId, content });

export interface Updates {
  /** What changed since the last call. An error at the very end is held back: `takeError` gives it. */
  next(s: CodeSession): SessionUpdate[];
  /** The whole session, the user's messages included (session/load). */
  replay(s: CodeSession): SessionUpdate[];
  /** Marks a session's state as already known to the client (session/resume), so only what comes next is sent. */
  skip(s: CodeSession): void;
  /** A call of a subagent or a script that needs an answer: shown as a call of its own from now on. */
  show(id: string): void;
  /** The error the session ends with, if it is new, marked as told. */
  takeError(s: CodeSession): string | null;
}

/** `contextTokens`: the current model's window, for the usage line. */
export function sessionUpdates(root: string, contextTokens: () => number, current: Current = () => null): Updates {
  /** Text sent so far, by message id; `n` counts restarts (a reply cut off and begun again gets a new message). */
  const sent = new Map<string, { text: string; n: number }>();
  const seen = new Map<string, AgentItem>();
  const calls = new Map<string, string>();
  const nested = new Set<string>();
  const told = new Set<string>();
  let todos: readonly Todo[] | null = null;
  let title: string | null = null;
  let usage = "";

  const stream = (kind: "agent_message_chunk" | "agent_thought_chunk", id: string, now: string): SessionUpdate[] => {
    const was = sent.get(id) ?? { text: "", n: 0 };
    if (now === was.text) return [];
    const restarted = !now.startsWith(was.text);
    const n = restarted ? was.n + 1 : was.n;
    sent.set(id, { text: now, n });
    const delta = restarted ? now : now.slice(was.text.length);
    return delta ? [chunk(kind, n ? `${id}-${n}` : id, text(delta))] : [];
  };

  const tool = (it: ToolItem): SessionUpdate[] => {
    const call = toolCall(root, it, current);
    const key = JSON.stringify(call);
    const was = calls.get(it.id);
    if (was === key) return [];
    calls.set(it.id, key);
    return [was === undefined ? { sessionUpdate: "tool_call", ...call } : { sessionUpdate: "tool_call_update", ...call }];
  };

  const inside = (items: readonly AgentItem[] | undefined): SessionUpdate[] =>
    (items ?? []).flatMap((it) => (it.kind === "tool" ? [...(nested.has(it.id) ? tool(it) : []), ...inside(it.sub)] : []));

  const item = (it: AgentItem, last: boolean, user: boolean): SessionUpdate[] => {
    switch (it.kind) {
      case "user": {
        if (!user || it.auto) return [];
        const typed = it.command ?? it.text;
        const pictures = (it.attachments ?? []).flatMap((a) => imageBlock(a.dataUrl) ?? []);
        return [...(typed ? [text(typed)] : []), ...pictures].map((c) => chunk("user_message_chunk", it.id, c));
      }
      case "assistant":
        return [...stream("agent_thought_chunk", `${it.id}-t`, it.reasoning ?? ""), ...stream("agent_message_chunk", it.id, it.text)];
      case "tool":
        if (it.name === "ask_user") return it.status === "done" ? stream("agent_message_chunk", it.id, question(it.args)) : [];
        return SHOWN_AS.has(it.name) ? [] : [...tool(it), ...inside(it.sub)];
      case "plan":
        return stream("agent_message_chunk", it.id, it.plan);
      case "error":
        if (last || told.has(it.id)) return [];
        told.add(it.id);
        return stream("agent_message_chunk", it.id, it.text);
      default:
        return [];
    }
  };

  const walk = (s: CodeSession, user: boolean): SessionUpdate[] => {
    const out: SessionUpdate[] = [];
    s.items.forEach((it, i) => {
      const last = i === s.items.length - 1;
      // The host replaces an item when it changes, so the same object has nothing new; a held error is looked at again.
      if (seen.get(it.id) === it && it.kind !== "error") return;
      seen.set(it.id, it);
      out.push(...item(it, last && !user, user));
    });
    if (s.todos !== todos) {
      if (s.todos.length || todos?.length) out.push(planUpdate(s.todos));
      todos = s.todos;
    }
    if (s.title !== title) {
      title = s.title;
      out.push({ sessionUpdate: "session_info_update", title: s.title, updatedAt: new Date(s.updatedAt).toISOString() });
    }
    const last = s.items.findLast((it) => it.kind === "assistant" && !!it.usage);
    if (last?.kind === "assistant" && last.usage) {
      const cost = usageOf(s.items).cost;
      const now: SessionUpdate = { sessionUpdate: "usage_update", used: last.usage.input + last.usage.output, size: contextTokens(), ...(cost ? { cost: { amount: cost, currency: "USD" } } : {}) };
      const key = JSON.stringify(now);
      if (key !== usage) out.push(now);
      usage = key;
    }
    return out;
  };

  return {
    next: (s) => walk(s, false),
    replay: (s) => walk(s, true),
    skip(s) {
      walk(s, true);
    },
    show(id) {
      nested.add(id);
      // Its parent hasn't changed since: look at everything again (what was sent isn't sent twice).
      seen.clear();
    },
    takeError(s) {
      const it = s.items.at(-1);
      if (it?.kind !== "error" || told.has(it.id)) return null;
      told.add(it.id);
      return it.text;
    },
  };
}
