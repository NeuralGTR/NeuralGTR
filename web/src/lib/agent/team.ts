/**
 * Sessions that work together (docs/product/desktop.md#sessions-that-work-together): the project board, messages
 * between sessions, and a lead session's helper sessions. The agent host (host.ts) owns the state and the turns; the
 * pure parts are here so they are tested on their own: which files a running session holds, how a session is named in
 * a tool call, the board's text, and the notes one session's agent gets about another.
 */

import { touchedPaths } from "./instructions";
import type { AgentItem, Todo } from "./loop";
import type { CodeSession } from "./protocol";
import { toolKind } from "./tools";

/** Helper sessions of one lead that may run at once, and that it may have in all (archived ones don't count). */
export const MAX_RUNNING_HELPERS = 4;
export const MAX_HELPERS = 8;
/**
 * Turns the team starts on its own (a helper's end waking the lead, a message waking an idle team member) per message
 * the user sends to any of its sessions, so two agents can't keep each other running.
 */
export const MAX_TEAM_WAKES = 24;
/** How long wait_for_sessions waits by default, and at most. */
export const WAIT_MINUTES = { default: 20, max: 60 } as const;
/** How much of a session's last reply a note or the board carries. */
export const REPLY_CHARS = 6000;
export const MESSAGE_CHARS = 4000;

/** What the host knows about each session for the board. */
export interface BoardEntry {
  session: CodeSession;
  /** Its turn is running (`waiting`: on the user's answer to a tool call). */
  state: "working" | "waiting" | "idle";
  /** Files it edited in its running turn: no other session in the same folder may edit them until it ends. */
  held: string[];
  /** Waiting in wait_for_sessions on these sessions. */
  waitingOn: string[];
}

/** The files a running turn holds: every file an edit call touched from `from` (the turn's first item) on. */
export function heldFiles(items: readonly AgentItem[], from: number): string[] {
  const out = new Set<string>();
  for (const it of items.slice(from)) {
    if (it.kind !== "tool" || toolKind(it.name) !== "edit" || it.status === "denied" || it.status === "error") continue;
    for (const p of touchedPaths(it.name, it.args)) out.add(normalPath(p));
  }
  return [...out];
}

/** A project-relative path in one spelling ("./src/a.ts" and "src//a.ts" are "src/a.ts"). */
export const normalPath = (p: string) =>
  p
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^(\.\/)+/, "")
    .replace(/\/$/, "");

/** The held files among `paths`, as "path" → the session that holds it. */
export function heldConflict(paths: readonly string[], others: readonly { title: string; id: string; held: readonly string[] }[]): { path: string; title: string; id: string } | null {
  for (const p of paths.map(normalPath))
    for (const o of others) if (o.held.includes(p)) return { path: p, title: o.title, id: o.id };
  return null;
}

/** Why an edit is refused because another running session in the same folder holds the file. */
export const heldRefusal = (c: { path: string; title: string; id: string }) =>
  `Not changed: ${c.path} is being edited by the session “${c.title}” (id ${c.id}), which is working in this folder now. Work on other files, ask it with message_session, or wait for it with wait_for_sessions, so the two of you don't overwrite each other.`;

/**
 * The session a tool call names: by id, by the start of its id (4 characters or more), or by its title when only one
 * session has it. Null when none or several match.
 */
export function findSession(list: readonly CodeSession[], ref: string): CodeSession | null {
  const r = ref.trim();
  if (!r) return null;
  const byId = list.find((s) => s.id === r);
  if (byId) return byId;
  const prefix = r.length >= 4 ? list.filter((s) => s.id.startsWith(r)) : [];
  if (prefix.length === 1) return prefix[0];
  const byTitle = list.filter((s) => s.title.toLowerCase() === r.replace(/^[“"]|[”"]$/g, "").toLowerCase());
  return byTitle.length === 1 ? byTitle[0] : null;
}

/** Whether `from` waiting on `targets` would close a loop: one of them already waits, directly or not, on `from`. */
export function waitCycle(waits: ReadonlyMap<string, readonly string[]>, from: string, targets: readonly string[]): boolean {
  const seen = new Set<string>();
  const stack = [...targets];
  while (stack.length) {
    const x = stack.pop()!;
    if (x === from) return true;
    if (seen.has(x)) continue;
    seen.add(x);
    stack.push(...(waits.get(x) ?? []));
  }
  return false;
}

/** The text of a session's last reply, cut to `max`. */
export function lastReply(items: readonly AgentItem[], max = REPLY_CHARS): string {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === "assistant" && it.text.trim()) return cut(it.text.trim(), max);
  }
  return "(no reply yet)";
}

const cut = (t: string, max: number) => (t.length > max ? `${t.slice(0, max)}\n[cut]` : t);

const doing = (todos: readonly Todo[]) => todos.find((t) => t.status === "in_progress")?.content;

/** The project board as the agent sees it (team_board). */
export function boardReport(entries: readonly BoardEntry[], self: string): string {
  if (!entries.length) return "No other sessions in this project.";
  const byId = new Map(entries.map((e) => [e.session.id, e.session]));
  const lines = entries.map(({ session: s, state, held, waitingOn }) => {
    const role = s.lead ? `helper of “${byId.get(s.lead)?.title ?? s.lead}”` : entries.some((e) => e.session.lead === s.id) ? "lead" : null;
    const where = s.branch ? `own worktree on ${s.branch}` : "the project's folder";
    const parts = [
      `- “${s.title}” (id ${s.id})${s.id === self ? " — you" : ""}`,
      `  ${state === "working" ? "working" : state === "waiting" ? "waiting for the user's answer" : "idle"}${role ? `, ${role}` : ""}, in ${where}`,
      ...(doing(s.todos) ? [`  doing: ${doing(s.todos)}`] : []),
      ...(held.length ? [`  editing: ${held.slice(0, 20).join(", ")}${held.length > 20 ? ` and ${held.length - 20} more` : ""}`] : []),
      ...(waitingOn.length ? [`  waiting for: ${waitingOn.map((id) => `“${byId.get(id)?.title ?? id}”`).join(", ")}`] : []),
    ];
    return parts.join("\n");
  });
  return `Sessions in this project (most recent first):\n${lines.join("\n")}`;
}

/** The first message of a helper session: its part of the lead's task. */
export const helperBrief = (lead: string, prompt: string) =>
  `(Sent by the lead session “${lead}”, not the user.) You are a helper session: the lead split a larger task and gave you this part. Do it in your own worktree, check it, then end with a short report for the lead.\n\n${prompt}`;

/** A message from another session, as a line in the notes the agent gets between steps. */
export const mailLine = (from: { title: string; id: string }, text: string) =>
  `Message from the session “${from.title}” (id ${from.id}), another agent, not the user (reply with message_session if needed): ${text}`;

/** What a lead is told when one of its helpers ends a turn. */
export const helperEndedLine = (h: CodeSession, end: "done" | "stopped" | "failed" | "waiting") =>
  `The helper session “${h.title}” (id ${h.id}${h.branch ? `, branch ${h.branch}` : ""}) ${
    end === "done" ? "finished its turn" : end === "stopped" ? "was stopped" : end === "waiting" ? "stopped to ask the user something" : "ended with an error"
  }. Its last reply:\n${lastReply(h.items)}\nReview its branch, then merge it with merge_helper, message it with what to change, or wait for the others.`;

/** The note that starts a turn in an idle team member (a lead woken by its helpers, a helper by its lead). */
export const wakeNote = (lines: readonly string[]) => `(Sent by NeuralGTR Code, not the user.) ${lines.join("\n\n")}`;

/** A sidebar list with each lead's helpers right after it (newest first among them); a helper whose lead isn't listed keeps its place. */
export function teamOrder(list: readonly CodeSession[]): CodeSession[] {
  const shown = new Set(list.map((s) => s.id));
  const out: CodeSession[] = [];
  for (const s of list) {
    if (s.lead && shown.has(s.lead)) continue;
    out.push(s, ...list.filter((h) => h.lead === s.id));
  }
  return out;
}

/** What wait_for_sessions returns: each session's state and, for one that ended, its last reply. */
export function waitReport(entries: readonly BoardEntry[], timedOut: boolean): string {
  const head = timedOut ? "Stopped waiting: the time ran out. Some sessions are still working." : "Done waiting.";
  const lines = entries.map(({ session: s, state }) =>
    state === "working"
      ? `- “${s.title}” (id ${s.id}): still working.`
      : state === "waiting"
        ? `- “${s.title}” (id ${s.id}): waiting for the user to answer a tool call in that session. Tell the user, or wait again later.`
        : `- “${s.title}” (id ${s.id})${s.branch ? `, branch ${s.branch}` : ""}: idle. Its last reply:\n${lastReply(s.items)}`,
  );
  return `${head}\n${lines.join("\n")}`;
}
