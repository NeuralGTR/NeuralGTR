/**
 * Code session export and import (docs/product/code.md#exporting-and-importing-a-session): a session as one JSON
 * file, to keep, move to another computer or share. `strip` makes a copy fit to share: secrets redacted, file contents
 * (tool outputs, written text, attachments, edits) removed and paths replaced. Pure, so it is tested.
 */

import type { Attachment } from "@/types/chat";

import { newId, type AgentItem, type Todo } from "./loop";
import type { CodeSession } from "./protocol";
import { MODES, type Mode } from "./tools";

export const SESSION_FORMAT = "neuralgtr-code-session/v1";

/** The parts of a session a file carries; the rest (the project, a running turn, a lead, an automation) belongs to this computer. */
type Exported = Pick<CodeSession, "title" | "createdAt" | "updatedAt" | "items" | "todos" | "mode" | "model" | "variant" | "agent">;

export interface SessionFile {
  format: typeof SESSION_FORMAT;
  exportedAt: number;
  /** Secrets, file contents and paths were removed. */
  stripped: boolean;
  session: Exported;
}

/** What stands in for removed file contents and output. */
export const REMOVED = "[removed]";

/** Common secret shapes; `$1` keeps a `name=` prefix so the redaction still reads. */
const SECRETS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bglpat-[A-Za-z0-9_-]{16,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi,
  /\b([A-Za-z0-9_]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key)["']?\s*[:=]\s*["']?)[^\s"',;]{4,}/gi,
  /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)[^\s/@]+(?=@)/gi,
];

export function redactSecrets(text: string): string {
  let out = text;
  for (const re of SECRETS) out = out.replace(re, (m, keep?: unknown) => (typeof keep === "string" ? `${keep}[secret]` : "[secret]"));
  return out;
}

const HOME = /(?:\/Users\/|\/home\/)[^/\s"'`]+|[A-Za-z]:\\Users\\[^\\\s"'`]+/g;

/**
 * Text fit to share: the project's folders become `<project>`, any home folder `~`, secrets `[secret]`. `roots` is
 * longest first, so a worktree inside the main project's folder is replaced whole, not as `<project>/…/worktree`.
 */
export function cleanText(text: string, roots: readonly string[]): string {
  let inProject = text;
  for (const root of roots) inProject = inProject.split(root).join("<project>");
  return redactSecrets(inProject.replace(HOME, "~"));
}

/** Arguments that carry a file's text (write_file, edit_file, multi_edit, apply_patch, run_script) go entirely. */
const CONTENT_ARGS = new Set(["content", "old_string", "new_string", "edits", "patch", "script"]);

function cleanArgs(args: Record<string, unknown>, roots: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (CONTENT_ARGS.has(k)) out[k] = REMOVED;
    else if (typeof v === "string") out[k] = cleanText(v, roots);
    else if (v && typeof v === "object") out[k] = JSON.parse(cleanText(JSON.stringify(v), roots)) as unknown;
    else out[k] = v;
  }
  return out;
}

/** A call's arguments as the model wrote them (JSON text, maybe cut off while streaming). */
function cleanCallArguments(raw: string, roots: readonly string[]): string {
  try {
    const args: unknown = JSON.parse(raw);
    if (args && typeof args === "object" && !Array.isArray(args)) return JSON.stringify(cleanArgs(args as Record<string, unknown>, roots));
  } catch {
    // Not whole JSON: nothing can say which part is a file's text, so none of it is kept.
  }
  return raw ? JSON.stringify({ arguments: REMOVED }) : raw;
}

const cleanAttachment = (a: Attachment, roots: readonly string[]): Attachment => ({
  id: a.id,
  name: cleanText(a.name, roots),
  size: a.size,
  kind: a.kind,
  text: "",
  truncated: false,
});

export function cleanItem(it: AgentItem, roots: readonly string[]): AgentItem {
  switch (it.kind) {
    case "user":
      return { ...it, text: cleanText(it.text, roots), ...(it.command ? { command: cleanText(it.command, roots) } : {}), ...(it.attachments ? { attachments: it.attachments.map((a) => cleanAttachment(a, roots)) } : {}), ...(it.from ? { from: { ...it.from, title: cleanText(it.from.title, roots) } } : {}) };
    case "assistant":
      return {
        ...it,
        text: cleanText(it.text, roots),
        ...(it.reasoning ? { reasoning: cleanText(it.reasoning, roots) } : {}),
        calls: it.calls.map((c) => ({ ...c, arguments: cleanCallArguments(c.arguments, roots) })),
        ...(it.retries ? { retries: it.retries.map((r) => cleanText(r, roots)) } : {}),
      };
    case "tool": {
      const { edit: _edit, edits: _edits, image: _image, artifact: _artifact, app: _app, outputId: _outputId, ...rest } = it;
      void [_edit, _edits, _image, _artifact, _app, _outputId];
      return {
        ...rest,
        args: cleanArgs(it.args, roots),
        output: it.output ? REMOVED : "",
        ...(it.sub ? { sub: it.sub.map((s) => cleanItem(s, roots)) } : {}),
        ...(it.background ? { background: { ...it.background, ...(it.background.report ? { report: cleanText(it.background.report, roots) } : {}) } } : {}),
        ...(it.notice ? { notice: cleanText(it.notice, roots) } : {}),
      };
    }
    case "plan":
      return { ...it, plan: cleanText(it.plan, roots) };
    case "compaction":
      return { ...it, text: cleanText(it.text, roots), ...(it.error ? { error: cleanText(it.error, roots) } : {}) };
    case "error":
      return { ...it, text: cleanText(it.text, roots) };
    case "checkpoint":
      return it;
  }
}

/** Checkpoints point at this computer's snapshots, so they never leave it; a subagent's steps lose theirs too. */
export function withoutCheckpoints(items: AgentItem[]): AgentItem[] {
  return items.flatMap((it) => (it.kind === "checkpoint" ? [] : it.kind === "tool" && it.sub ? [{ ...it, sub: withoutCheckpoints(it.sub) }] : [it]));
}

/** The folders a session worked in, longest first, so a worktree inside the project's folder is replaced whole. */
export const sortRoots = (roots: readonly string[]) => [...new Set(roots.filter(Boolean))].sort((a, b) => b.length - a.length);

/**
 * The session as a file. `strip`: secrets, file contents and paths removed (`roots` are the folders it worked in, the
 * project's and its worktree's, each replaced by `<project>`; home folders become `~`). Titles and todos are cleaned too.
 */
export function exportSession(s: CodeSession, o: { strip: boolean; roots: readonly string[]; now: number }): SessionFile {
  const items = withoutCheckpoints(s.items);
  const roots = sortRoots(o.roots);
  const clean = (t: string) => (o.strip ? cleanText(t, roots) : t);
  return {
    format: SESSION_FORMAT,
    exportedAt: o.now,
    stripped: o.strip,
    session: {
      title: clean(s.title),
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      items: o.strip ? items.map((it) => cleanItem(it, roots)) : items,
      todos: s.todos.map((t) => ({ ...t, content: clean(t.content) })),
      mode: s.mode,
      ...(s.model ? { model: s.model } : {}),
      ...(s.variant ? { variant: s.variant } : {}),
      ...(s.agent ? { agent: s.agent } : {}),
    },
  };
}

export class SessionFileError extends Error {}

const ITEM_KINDS = new Set<AgentItem["kind"]>(["user", "assistant", "tool", "plan", "checkpoint", "compaction", "error"]);
const TODO_STATUS = new Set<Todo["status"]>(["pending", "in_progress", "completed"]);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string";

/** Checks an item's shape where the app reads it; a file that doesn't fit is refused whole. */
export function validItem(v: unknown): v is AgentItem {
  if (!isObj(v) || !str(v.id) || !ITEM_KINDS.has(v.kind as AgentItem["kind"])) return false;
  switch (v.kind) {
    case "user":
    case "error":
      return str(v.text) && (v.attachments === undefined || Array.isArray(v.attachments));
    case "assistant":
      return str(v.text) && Array.isArray(v.calls) && v.calls.every((c) => isObj(c) && str(c.id) && str(c.name) && str(c.arguments));
    case "tool":
      return str(v.callId) && str(v.name) && isObj(v.args) && str(v.status) && str(v.output) && (v.sub === undefined || (Array.isArray(v.sub) && v.sub.every(validItem)));
    case "plan":
      return str(v.plan) && str(v.status);
    case "compaction":
      return str(v.text) && str(v.status) && typeof v.steps === "number";
    default:
      return true;
  }
}

/** A step that was running when it was exported isn't running here: it shows as stopped. */
function settle(it: AgentItem): AgentItem {
  if (it.kind === "assistant") {
    const { streaming: _s, drafting: _d, retry: _r, reading: _p, ...rest } = it;
    void [_s, _d, _r];
    return rest;
  }
  if (it.kind === "tool") {
    const running = it.status === "running" || it.status === "waiting";
    return {
      ...it,
      status: running ? "stopped" : it.status,
      ...(it.background?.status === "running" ? { background: { ...it.background, status: "stopped" as const } } : {}),
      ...(it.sub ? { sub: it.sub.map(settle) } : {}),
    };
  }
  if (it.kind === "compaction" && it.status === "running") return { ...it, status: "failed", error: it.error ?? "Stopped when the session was exported." };
  return it;
}

/** A new session in `projectId` from a file's text; throws `SessionFileError` with a plain reason when it isn't one. */
export function importSession(text: string, projectId: string, now: number): CodeSession {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new SessionFileError("This file isn't JSON.");
  }
  if (!isObj(data) || data.format !== SESSION_FORMAT) throw new SessionFileError("This isn't a NeuralGTR Code session file.");
  const s = data.session;
  if (!isObj(s) || !Array.isArray(s.items) || !s.items.every(validItem)) throw new SessionFileError("The session in this file is damaged.");
  const todos = Array.isArray(s.todos) ? s.todos.filter((t): t is Todo => isObj(t) && str(t.content) && TODO_STATUS.has(t.status as Todo["status"])) : [];
  const mode: Mode = MODES.some((m) => m.id === s.mode) ? (s.mode as Mode) : "ask";
  return {
    id: newId(),
    projectId,
    title: str(s.title) && s.title.trim() ? s.title.slice(0, 200) : "Imported session",
    createdAt: typeof s.createdAt === "number" ? s.createdAt : now,
    updatedAt: now,
    items: withoutCheckpoints(s.items).map(settle),
    todos,
    mode,
    ...(str(s.model) ? { model: s.model } : {}),
    ...(str(s.variant) ? { variant: s.variant } : {}),
    ...(str(s.agent) ? { agent: s.agent } : {}),
  };
}
