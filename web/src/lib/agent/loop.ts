/**
 * NeuralGTR Code's agent loop (docs/product/desktop.md#the-coding-agent): send the session to the model
 * with the tools, stream its reply, run the tools it calls (asking the user first where the mode says
 * so), send the results back, and repeat until it answers without calling a tool. It runs in the page,
 * which already reaches every model (GTR, the user's providers, local models); the tools run in the
 * desktop app's main process. Kept free of React so it can be tested with a fake model.
 */

import type { StreamHandlers } from "@/lib/chat/api-client";
import type { ToolRunResult } from "@/lib/desktop/desktop-bridge";

import { toolsFor, type Mode } from "./tools";

export interface AgentToolCall {
  id: string;
  name: string;
  arguments: string;
}

export type ToolStatus = "waiting" | "running" | "done" | "error" | "denied" | "stopped";

export type AgentItem =
  | { kind: "user"; id: string; text: string; at: number }
  | {
      kind: "assistant";
      id: string;
      text: string;
      reasoning?: string;
      calls: AgentToolCall[];
      at: number;
      streaming?: boolean;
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
      exitCode?: number;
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
  | { kind: "error"; id: string; text: string };

export interface Todo {
  content: string;
  status: "pending" | "in_progress" | "completed";
}

type Message = {
  role: string;
  content: string | null;
  tool_calls?: {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }[];
  tool_call_id?: string;
};

export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

/** The session as chat messages. Every tool call gets a result, also ones that never ran (stopped). */
export function toMessages(items: readonly AgentItem[], system: string): Message[] {
  const out: Message[] = [{ role: "system", content: system }];
  const results = new Map<string, Extract<AgentItem, { kind: "tool" }>>();
  for (const it of items) if (it.kind === "tool") results.set(it.callId, it);
  for (const it of items) {
    if (it.kind === "user") out.push({ role: "user", content: it.text });
    else if (it.kind === "assistant") {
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
            }
          : {}),
      });
      for (const c of it.calls) {
        const r = results.get(c.id);
        const content =
          !r || r.status === "waiting" || r.status === "running" || r.status === "stopped"
            ? "Not run: the user stopped the task."
            : r.status === "denied"
              ? "The user declined this call. Ask them what they want, or try another way."
              : r.status === "error"
                ? `Error: ${r.output}`
                : r.output;
        out.push({ role: "tool", tool_call_id: c.id, content });
      }
    }
  }
  return out;
}

/**
 * Fits the messages into about `budgetChars`: the oldest tool outputs are shortened first (they are the
 * bulk and the least needed later), then the oldest assistant texts. The system prompt, the user's
 * messages and the latest turn stay whole.
 */
export function fitMessages(messages: Message[], budgetChars: number): Message[] {
  const out = messages.map((m) => ({ ...m }));
  const size = () => out.reduce((n, m) => n + (m.content?.length ?? 0) + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0), 0);
  let total = size();
  if (total <= budgetChars) return out;
  const lastUser = out.map((m) => m.role).lastIndexOf("user");
  for (const role of ["tool", "assistant"]) {
    for (let i = 1; i < lastUser && total > budgetChars; i++) {
      const m = out[i];
      if (m.role !== role || !m.content || m.content.length <= 400) continue;
      const short = `${m.content.slice(0, 300)}\n[older ${role === "tool" ? "output" : "text"} shortened to save space]`;
      total -= m.content.length - short.length;
      m.content = short;
    }
  }
  return out;
}

export interface RunOptions {
  items: AgentItem[];
  system: string;
  model: string;
  /** Read at each step, so switching modes mid-task applies to the next call. */
  mode: () => Mode;
  contextTokens: number;
  maxSteps?: number;
  /** Extra request fields (the model's own options). */
  extra?: Record<string, unknown>;
  needsApproval: (name: string, args: Record<string, unknown>) => boolean;
  approve: (item: Extract<AgentItem, { kind: "tool" }>) => Promise<"once" | "always" | "deny">;
  exec: (name: string, args: Record<string, unknown>, callId: string) => Promise<ToolRunResult>;
  onTodos: (todos: Todo[]) => void;
  complete: (body: Record<string, unknown>, handlers: StreamHandlers, signal: AbortSignal) => Promise<void>;
  update: (items: AgentItem[]) => void;
  signal: AbortSignal;
}

export type RunEnd = "done" | "plan" | "stopped" | "steps" | "error";

function parseArgs(raw: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(raw || "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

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

export async function runAgent(o: RunOptions): Promise<{ items: AgentItem[]; end: RunEnd }> {
  let items = [...o.items];
  const set = (next: AgentItem[]) => {
    items = next;
    o.update(items);
  };
  const patch = (id: string, change: Partial<AgentItem>) => set(items.map((it) => (it.id === id ? ({ ...it, ...change } as AgentItem) : it)));
  const maxSteps = o.maxSteps ?? 60;

  for (let step = 0; step < maxSteps; step++) {
    if (o.signal.aborted) return { items, end: "stopped" };
    const mode = o.mode();
    const messages = fitMessages(toMessages(items, o.system), Math.max(8000, o.contextTokens * 3 - 12_000));
    const reply: Extract<AgentItem, { kind: "assistant" }> = {
      kind: "assistant",
      id: newId(),
      text: "",
      calls: [],
      at: Date.now(),
      streaming: true,
    };
    set([...items, reply]);
    let calls: AgentToolCall[] = [];
    try {
      let text = "";
      let reasoning = "";
      let last = 0;
      const flush = (force = false) => {
        if (!force && Date.now() - last < 50) return;
        last = Date.now();
        patch(reply.id, { text, reasoning: reasoning || undefined });
      };
      await o.complete(
        {
          model: o.model,
          messages,
          tools: toolsFor(mode),
          temperature: 0.2,
          max_tokens: 8192,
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
          onFinish: (_reason, _usage, toolCalls) => {
            calls = toolCalls.map((c) => ({
              id: c.id,
              name: c.name,
              arguments: c.arguments,
            }));
          },
        },
        o.signal,
      );
      patch(reply.id, {
        text,
        reasoning: reasoning || undefined,
        calls,
        streaming: false,
      });
    } catch (e) {
      patch(reply.id, { streaming: false });
      if (o.signal.aborted) return { items, end: "stopped" };
      set([
        ...items,
        {
          kind: "error",
          id: newId(),
          text: e instanceof Error ? e.message : String(e),
        },
      ]);
      return { items, end: "error" };
    }
    if (!calls.length) return { items, end: "done" };

    for (const call of calls) {
      const args = parseArgs(call.arguments);
      const tool: Extract<AgentItem, { kind: "tool" }> = {
        kind: "tool",
        id: newId(),
        callId: call.id,
        name: call.name,
        args: args ?? {},
        status: "running",
        output: "",
      };
      if (o.signal.aborted) {
        set([...items, { ...tool, status: "stopped" }]);
        continue;
      }
      if (!args) {
        set([
          ...items,
          {
            ...tool,
            status: "error",
            output: "The arguments were not valid JSON. Call the tool again with a JSON object.",
          },
        ]);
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
        return { items, end: "plan" };
      }
      if (o.needsApproval(call.name, args)) {
        set([...items, { ...tool, status: "waiting" }]);
        const answer = await o.approve({ ...tool, status: "waiting" });
        if (o.signal.aborted) {
          patch(tool.id, { status: "stopped" });
          continue;
        }
        if (answer === "deny") {
          patch(tool.id, { status: "denied", output: "Declined." });
          continue;
        }
        patch(tool.id, { status: "running" });
      } else {
        set([...items, tool]);
      }
      try {
        const r = await o.exec(call.name, args, call.id);
        patch(tool.id, {
          status: o.signal.aborted ? "stopped" : "done",
          output: r.output,
          edit: r.edit,
          exitCode: r.exitCode,
        });
      } catch (e) {
        patch(tool.id, {
          status: o.signal.aborted ? "stopped" : "error",
          output: e instanceof Error ? e.message : String(e),
        });
      }
    }
  }
  set([
    ...items,
    {
      kind: "error",
      id: newId(),
      text: `Stopped after ${maxSteps} steps. Send a message to let it continue.`,
    },
  ]);
  return { items, end: "steps" };
}
