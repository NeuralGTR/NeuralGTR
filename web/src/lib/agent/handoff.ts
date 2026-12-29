/**
 * Handing a chat's task to NeuralGTR Code (docs/product/web.md#continue-in-code): in the desktop app a chat can move its
 * task into a new Code session in a project the user picks, from the chat's menu or when the model calls
 * `continue_in_code`; in a browser signed in to the account the same request gives an `ngtr --from-chat` command
 * (lib/agent/terminal-handoff-machine.ts). The session's first message is the goal followed by the chat's latest messages, and the files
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
      "Move this chat's task into a new NeuralGTR Code session, the coding agent that works in a project folder on the user's computer (reads and edits files, runs commands and tests). Call it when the user asks to continue or do the task in Code, or says yes after you suggest it; never on your own for a task that fits here. The app shows the user a dialog to confirm: in the desktop app they pick the project folder, in a browser they get a command that starts ngtr (Code in the terminal) in their folder. The session then starts with `task`, followed by this chat's latest messages and their attached files.",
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
          description: "The project folder's name, when the user named one. Leave it out otherwise; the user picks it (in a browser, the folder they run the command in).",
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

/** How a hand-off ended, for the model that asked for it. `command`: outside the desktop app, the user got an ngtr command to run. */
export type HandoffOutcome = { status: "started"; project: string } | { status: "command" } | { status: "cancelled" } | { status: "unavailable" };

export function handoffResult(o: HandoffOutcome): { output: string; ok: boolean } {
  if (o.status === "started")
    return { output: `Started a Code session in the project "${o.project}" with the task and this chat's context. The user is in Code now and follows it there; say so in one line and don't carry on with the task here.`, ok: true };
  if (o.status === "command")
    return { output: "The user got a command to run in their project's folder: ngtr, NeuralGTR Code in the terminal, starts a session there with the task and this chat's context. Say in one line that the work continues there, and don't carry on with the task here.", ok: true };
  if (o.status === "cancelled") return { output: "The user closed the dialog without starting a Code session. Carry on here, or ask what they'd like.", ok: true };
  return { output: "Code isn't available here: it runs in the NeuralGTR desktop app, or in a terminal with ngtr once the user is signed in to their NeuralGTR account.", ok: false };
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

/**
 * Whether a dialog can answer a hand-off here: the desktop app's (a Code session) or, in a browser signed in to the
 * account, the one that gives an ngtr command. The menu item and the continue_in_code tool are offered only then.
 */
export const handoffAvailable = () => handler !== null;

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

// ---- a hand-off to ngtr through the account (docs/product/web.md#continue-in-code) ----

/**
 * Outside the desktop app the session starts in ngtr: the browser (or the extension) leaves the first message in the
 * account under a short code, and `ngtr --from-chat <code>`, signed in to the same account, takes it once.
 */
export interface HandoffPayload {
  title: string;
  text: string;
  attachments: Attachment[];
}

export const HANDOFF_TTL_MS = 10 * 60_000;
export const HANDOFF_TEXT_MAX = 40_000;
/** The whole hand-off as JSON: files are text, or images already scaled to 1024 px. */
export const HANDOFF_BYTES_MAX = 8 * 1024 * 1024;
/** Two groups of five from an alphabet without look-alikes (no 0/O, 1/I/L, U). */
export const HANDOFF_CODE = /^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/;

/** A code as typed: upper case, the dash where it belongs, look-alikes read as the digits they stand for. */
export function normalizeHandoffCode(raw: string): string | null {
  const c = raw.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  const code = c.length === 10 ? `${c.slice(0, 5)}-${c.slice(5)}` : c;
  return HANDOFF_CODE.test(code) ? code : null;
}

const KINDS = new Set(["text", "pdf", "image"]);

/** A hand-off from outside (a request body, the server's answer), checked; null when it isn't one. */
export function cleanHandoff(raw: unknown): HandoffPayload | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (typeof r.text !== "string" || !r.text.trim() || r.text.length > HANDOFF_TEXT_MAX) return null;
  if (!Array.isArray(r.attachments) || r.attachments.length > MAX_FILES) return null;
  const attachments: Attachment[] = [];
  for (const a of r.attachments as Record<string, unknown>[]) {
    if (!a || typeof a.id !== "string" || typeof a.name !== "string" || typeof a.kind !== "string" || !KINDS.has(a.kind) || typeof a.text !== "string") return null;
    if (a.dataUrl !== undefined && (typeof a.dataUrl !== "string" || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(a.dataUrl))) return null;
    attachments.push({
      id: a.id.slice(0, 100),
      name: a.name.replace(/[\u0000-\u001f]/g, "").slice(0, 200),
      size: typeof a.size === "number" && a.size >= 0 ? a.size : a.text.length,
      kind: a.kind as Attachment["kind"],
      text: a.text,
      truncated: a.truncated === true,
      ...(typeof a.dataUrl === "string" ? { dataUrl: a.dataUrl } : {}),
      ...(typeof a.description === "string" ? { description: a.description.slice(0, 4000) } : {}),
    });
  }
  const title = typeof r.title === "string" ? r.title.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 200) : "";
  const out = { title, text: r.text, attachments };
  return JSON.stringify(out).length <= HANDOFF_BYTES_MAX ? out : null;
}

/** The command the user runs in their project's folder. */
export const handoffCommand = (code: string) => `ngtr --from-chat ${code}`;
