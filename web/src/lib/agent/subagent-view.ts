/**
 * The subagents of a session as a tree, for the live view (docs/product/code.md#the-subagent-tree): who started whom,
 * what each is doing, and which can be stopped. Read from the transcript's items, so every client sees the same tree.
 */

import { toolActivity } from "./activity";
import { turnStart, usageOf } from "./limits";
import type { AgentItem } from "./loop";

type ToolItem = Extract<AgentItem, { kind: "tool" }>;

export type SubagentState = "waiting" | "working" | "done" | "failed" | "stopped" | "declined";

export interface SubagentNode {
  /** Its `task` call's item id: what `session.stop-subagent` takes. */
  id: string;
  title: string;
  /** The agent it runs as (agents.ts), when known. */
  agent: string | null;
  state: SubagentState;
  background: boolean;
  /** The call it is on now, in words; null while it thinks or once it ended. */
  doing: string | null;
  steps: number;
  tokens: number;
  children: SubagentNode[];
}

const STATES: Record<ToolItem["status"], SubagentState> = { waiting: "waiting", running: "working", done: "done", error: "failed", denied: "declined", stopped: "stopped" };

function node(it: ToolItem): SubagentNode {
  const sub = it.sub ?? [];
  const calls = sub.filter((s): s is ToolItem => s.kind === "tool");
  // One in the background: its call is done at once, and the background state says how it is going.
  const state = STATES[it.background ? it.background.status : it.status];
  const step = state === "working" ? calls.findLast((s) => s.status === "running") : undefined;
  return {
    id: it.id,
    // Never half of an emoji at the end.
    title: String(it.args.description || it.args.prompt || "").replace(/\s+/g, " ").trim().slice(0, 120).replace(/[\uD800-\uDBFF]$/, ""),
    agent: it.subagent?.agent ?? null,
    state,
    background: !!it.background,
    doing: step ? toolActivity(step.name, step.args) : null,
    steps: calls.length,
    tokens: usageOf(sub).tokens,
    children: calls.filter((c) => c.name === "task" && c.subagent).map(node),
  };
}

/** The subagents of the last message, and any from before it still working in the background. */
export function subagentNodes(items: readonly AgentItem[]): SubagentNode[] {
  const turn = turnStart(items);
  return items.flatMap((it, i) => (it.kind === "tool" && it.name === "task" && it.subagent && (i > turn || it.background?.status === "running") ? [node(it)] : []));
}

/** How many of them are at work, over every level. */
export const workingCount = (nodes: readonly SubagentNode[]): number => nodes.reduce((n, x) => n + (x.state === "working" ? 1 : 0) + workingCount(x.children), 0);
