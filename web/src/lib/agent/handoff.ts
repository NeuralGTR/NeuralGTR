/**
 * Handing a chat's task to NeuralGTR Code (docs/product/web.md#continue-in-code): in the desktop app a chat can move its
 * task into a new Code session in a project the user picks, from the chat's menu or when the model calls
 * `continue_in_code`. The session's first message is the goal followed by the chat's latest messages, and the files
 * attached to them go along. The user always picks the project and confirms in the app's dialog
 * (components/chat/handoff-dialog.tsx, lib/agent/handoff-machine.ts); the model's call only opens it.
 */

import type { Attachment, ChatMessage } from "@/types/chat";

export const HANDOFF_TOOL_NAME = "continue_in_code";

export const HANDOFF_TOOL = {
  type: "function",
  function: {
    name: HANDOFF_TOOL_NAME,
    description:
      "Move this chat's task into a new NeuralGTR Code session, the coding agent that works in a project folder on this computer (reads and edits files, runs commands and tests). Call it when the user asks to continue or do the task in Code, or says yes after you suggest it; never on your own for a task that fits here. The app shows the user a dialog to pick the project folder and confirm; the session then starts with `task`, followed by this chat's latest messages and their attached files.",
    parameters: {
      type: "object",
      properties: {
        task: {
          type: "string",
          description:
            "The session's first message, for an agent that hasn't seen this chat: the goal, what was decided here, constraints, and what done looks like. Plain words, no greeting.",
        },
        project: {
          type: "string",
          description: "The project folder's name, when the user named one. Leave it out otherwise; the user picks it.",
        },
      },
      required: ["task"],
    },
  },
} as const;

export const isHandoffTool = (name: string) => name === HANDOFF_TOOL_NAME;

export const HANDOFF_PROMPT = `Moving work to Code: when the user wants this task done in NeuralGTR Code (a project's files, commands, tests), call ${HANDOFF_TOOL_NAME} with the task written for an agent that hasn't seen this chat. The user picks the project and confirms. Once it has started, say in one line that the work continues in Code, and don't carry on with it here.`;

export function describeHandoffCall(args: Record<string, unknown>, running: boolean): string {
  const project = typeof args.project === "string" && args.project.trim() ? ` (${args.project.trim()})` : "";
  return running ? `Moving the task to Code${project}` : `Moved the task to Code${project}`;
}

/** What the chat had when the hand-off began: its title and the messages shown (the current branch). */
export interface HandoffChat {
  title: string;
  messages: readonly ChatMessage[];
}

/** How much of the chat goes along: the newest messages first, each cut, within the whole budget. */
export const CONTEXT_BUDGET = 8000;
export const MESSAGE_CHARS = 2000;
export const MAX_FILES = 10;

/** The chat's messages a session needs: what the user and the model wrote, not tool runs or empty replies. */
const said = (m: ChatMessage) => (m.role === "user" || m.role === "assistant") && !m.codeRun && (!!m.content.trim() || !!m.attachments?.length);

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text);

/** The goal the dialog starts with when the user opens it from the menu: the latest thing they asked. */
export function defaultGoal(chat: HandoffChat): string {
  const last = [...chat.messages].reverse().find((m) => m.role === "user" && !m.codeRun && m.content.trim());
  return last ? cut(last.content.trim(), MESSAGE_CHARS) : "";
}

/** The latest messages that fit the budget, oldest first, and how many earlier ones were left out. */
export function contextMessages(chat: HandoffChat): { kept: ChatMessage[]; left: number } {
  const all = chat.messages.filter(said);
  const kept: ChatMessage[] = [];
  let used = 0;
  for (let i = all.length - 1; i >= 0; i--) {
    const size = Math.min(all[i].content.trim().length, MESSAGE_CHARS) + 20;
    if (kept.length && used + size > CONTEXT_BUDGET) break;
    kept.unshift(all[i]);
    used += size;
  }
  return { kept, left: all.length - kept.length };
}

/**
 * The Code session's first message and attachments: the goal, then (when `include`) the chat's latest messages,
 * labelled, with the files attached to them (at most MAX_FILES, the newest).
 */
export function handoffMessage(goal: string, chat: HandoffChat, include: boolean): { text: string; attachments: Attachment[] } {
  const head = goal.trim();
  if (!include) return { text: head, attachments: [] };
  const { kept, left } = contextMessages(chat);
  if (!kept.length) return { text: head, attachments: [] };
  // The newest messages' files first, each once; then back in the chat's order.
  const groups: Attachment[][] = [];
  const seen = new Set<string>();
  for (const m of [...kept].reverse()) {
    const group: Attachment[] = [];
    for (const a of m.attachments ?? []) {
      if (seen.size >= MAX_FILES || seen.has(a.id)) continue;
      seen.add(a.id);
      group.push(a);
    }
    groups.unshift(group);
  }
  const lines = kept.map((m) => {
    const names = m.attachments?.length ? ` [attached: ${m.attachments.map((a) => a.name).join(", ")}]` : "";
    return `${m.role === "user" ? "User" : "Assistant"}${names}: ${cut(m.content.trim(), MESSAGE_CHARS)}`;
  });
  const intro = `Context from the chat "${chat.title}"${left ? ` (its latest messages; ${left} earlier left out)` : ""}:`;
  return { text: [head, intro, ...lines].filter(Boolean).join("\n\n"), attachments: groups.flat() };
}

/** The project a model's hint names: an exact name first, then one that contains it; null when none or several match. */
export function matchProject<P extends { id: string; name: string }>(projects: readonly P[], hint: string | undefined): P | null {
  const h = hint?.trim().toLowerCase();
  if (!h) return null;
  const exact = projects.filter((p) => p.name.toLowerCase() === h);
  if (exact.length === 1) return exact[0];
  const near = projects.filter((p) => p.name.toLowerCase().includes(h) || h.includes(p.name.toLowerCase()));
  return near.length === 1 ? near[0] : null;
}

/** How a hand-off ended, for the model that asked for it. */
export type HandoffOutcome = { status: "started"; project: string } | { status: "cancelled" } | { status: "unavailable" };

export function handoffResult(o: HandoffOutcome): { output: string; ok: boolean } {
  if (o.status === "started")
    return { output: `Started a Code session in the project "${o.project}" with the task and this chat's context. The user is in Code now and follows it there; say so in one line and don't carry on with the task here.`, ok: true };
  if (o.status === "cancelled") return { output: "The user closed the dialog without starting a Code session. Carry on here, or ask what they'd like.", ok: true };
  return { output: "Code isn't available here: it runs in the NeuralGTR desktop app.", ok: false };
}

// ---- the request channel: use-chat asks, the app's dialog (hooks/use-code-handoff.ts) answers ----

export interface HandoffRequest {
  id: string;
  goal: string;
  chat: HandoffChat;
  projectHint?: string;
  via: "menu" | "tool";
}

type Handler = (req: HandoffRequest, done: (o: HandoffOutcome) => void) => () => void;
let handler: Handler | null = null;

/** The dialog registers here while the app is mounted; returns the unregister function. */
export function onHandoffRequest(fn: Handler): () => void {
  handler = fn;
  return () => {
    if (handler === fn) handler = null;
  };
}

/** Opens the dialog and resolves when the user starts or closes it; `signal` (a stopped reply) closes it. */
export function requestHandoff(req: HandoffRequest, signal?: AbortSignal): Promise<HandoffOutcome> {
  const h = handler;
  if (!h || signal?.aborted) return Promise.resolve(h ? { status: "cancelled" } : { status: "unavailable" });
  return new Promise((resolve) => {
    let settled = false;
    const finish = (o: HandoffOutcome) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      resolve(o);
    };
    const close = h(req, finish);
    const onAbort = () => {
      close();
      finish({ status: "cancelled" });
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
