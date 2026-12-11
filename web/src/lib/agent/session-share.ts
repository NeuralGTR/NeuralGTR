/**
 * A Code session as a read-only link (docs/product/sharing.md#code-session-links): **Export to share**'s stripped session
 * (lib/agent/session-export.ts: secrets redacted, file contents and command output removed, paths replaced), with what
 * each edit changed in the project as a file name and line counts, and, only when the person sharing it chooses, the
 * changed lines. The browser makes it (`shareSession`, it knows the project's folders) and the server checks it again
 * (`cleanSharedSession`): only the fields the share page shows are kept, everything is stripped a second time, and the
 * size is capped. Pure, so it is tested.
 */

import { modelName } from "@/lib/models/providers";

import { diffLines, diffStats, hunks } from "./diff";
import type { AgentItem } from "./loop";
import type { CodeSession } from "./protocol";
import { cleanItem, cleanText, sortRoots, validItem, withoutCheckpoints } from "./session-export";

export const SHARE_FORMAT = "neuralgtr-code-share/v1";

/** One file an edit changed: its path in the project and how many lines, and the changed lines when they are shared. */
export interface SharedChange {
  path: string;
  added: number;
  removed: number;
  /** The changed lines with 3 lines around each part, as a unified diff without file headers; only with `diffs`. */
  diff?: string;
  /** The diff was longer than `SESSION_SHARE_LIMITS.diffLines` and was cut there. */
  cut?: boolean;
}

export interface SharedSessionContent {
  format: typeof SHARE_FORMAT;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** The model's own name, without which connection it went through. */
  model?: string;
  items: AgentItem[];
  /** The files each edit changed, by the tool item's id. */
  changes: Record<string, SharedChange[]>;
  /** The person sharing it chose to include the changed lines. */
  diffs: boolean;
}

export const SESSION_SHARE_LIMITS = {
  /** One shared session as JSON. */
  bytes: 4_000_000,
  /** Shared sessions per account. */
  perOwner: 200,
  /** Lines of one file's diff. */
  diffLines: 400,
  title: 200,
} as const;

export class SharedSessionError extends Error {}

/** A path inside the project: relative, or under `<project>`. Anything else (a home folder, another drive) is outside. */
const inProject = (p: string) => p.length > 0 && p.length <= 500 && !/^(?:[/\\~]|[A-Za-z]:)/.test(p) && !p.split(/[/\\]/).includes("..");
const projectPath = (p: string) => p.replace(/^<project>[/\\]?/, "");

function unified(before: string, after: string): { text: string; cut: boolean } {
  const out: string[] = [];
  for (const h of hunks(diffLines(before, after), 3)) {
    out.push(`@@ -${h.oldStart} +${h.newStart} @@`);
    for (const l of h.lines) out.push(`${l.type === "add" ? "+" : l.type === "del" ? "-" : " "}${l.text}`);
  }
  const cut = out.length > SESSION_SHARE_LIMITS.diffLines;
  return { text: out.slice(0, SESSION_SHARE_LIMITS.diffLines).join("\n"), cut };
}

/** Every tool item, subagents' steps included. */
function tools(items: readonly AgentItem[]): Extract<AgentItem, { kind: "tool" }>[] {
  return items.flatMap((it) => (it.kind === "tool" ? [it, ...tools(it.sub ?? [])] : []));
}

/**
 * The session fit for a link. `roots`: the folders it worked in (the project's, a worktree's), each replaced by
 * `<project>`. `diffs`: include the changed lines of files in the project (secrets in them redacted); without it only
 * each file's path and line counts go. Files outside the project never go.
 */
export function shareSession(s: CodeSession, o: { roots: readonly string[]; diffs: boolean }): SharedSessionContent {
  const roots = sortRoots(o.roots);
  const changes: Record<string, SharedChange[]> = {};
  for (const t of tools(s.items)) {
    if (t.status !== "done") continue;
    const list = (t.edits ?? (t.edit ? [t.edit] : [])).flatMap((e): SharedChange[] => {
      const path = projectPath(cleanText(e.path, roots));
      if (!inProject(path)) return [];
      const stats = diffStats(diffLines(e.before, e.after));
      if (!o.diffs) return [{ path, ...stats }];
      const d = unified(e.before, e.after);
      return [{ path, ...stats, diff: cleanText(d.text, roots), ...(d.cut ? { cut: true } : {}) }];
    });
    if (list.length) changes[t.id] = list;
  }
  const exported = withoutCheckpoints(s.items).map((it) => cleanItem(it, roots));
  return {
    format: SHARE_FORMAT,
    title: cleanText(s.title, roots).slice(0, SESSION_SHARE_LIMITS.title),
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    ...(s.model ? { model: cleanText(modelName(s.model), roots).slice(0, 100) } : {}),
    items: exported.map(publicItem),
    changes,
    diffs: o.diffs,
  };
}

// ---------------------------------------------------------------- the server's check

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

/**
 * Only the fields the share page shows, so nothing a newer or buggy app adds to an item (a screenshot, a file's text)
 * is published by accident. Running steps show as stopped: the link is a copy, nothing runs in it.
 */
function publicItem(it: AgentItem): AgentItem {
  switch (it.kind) {
    case "user":
      return {
        kind: "user",
        id: it.id,
        text: it.text,
        at: num(it.at),
        ...(it.auto ? { auto: it.auto } : {}),
        ...(it.command ? { command: it.command } : {}),
        ...(it.steer ? { steer: true } : {}),
        ...(it.from ? { from: { id: "", title: String(it.from.title) } } : {}),
        ...(it.attachments?.length ? { attachments: it.attachments.map((a) => ({ id: String(a.id), name: String(a.name), size: num(a.size), kind: a.kind, text: "", truncated: false })) } : {}),
      };
    case "assistant":
      return {
        kind: "assistant",
        id: it.id,
        text: it.text,
        at: num(it.at),
        calls: it.calls.map((c) => ({ id: c.id, name: c.name, arguments: c.arguments })),
        ...(it.reasoning ? { reasoning: it.reasoning } : {}),
        ...(it.retries?.length ? { retries: it.retries.map(String) } : {}),
      };
    case "tool": {
      const running = it.status === "running" || it.status === "waiting";
      return {
        kind: "tool",
        id: it.id,
        callId: it.callId,
        name: it.name,
        args: it.args,
        status: running ? "stopped" : it.status,
        output: it.output,
        ...(typeof it.exitCode === "number" ? { exitCode: it.exitCode } : {}),
        ...(it.sub ? { sub: it.sub.map(publicItem) } : {}),
        ...(it.subagent ? { subagent: { id: "", agent: String(it.subagent.agent) } } : {}),
        ...(it.background
          ? { background: { status: it.background.status === "running" ? "stopped" : it.background.status, ...(it.background.report ? { report: String(it.background.report) } : {}) } }
          : {}),
      };
    }
    case "plan":
      return { kind: "plan", id: it.id, plan: it.plan, status: it.status };
    case "compaction":
      return { kind: "compaction", id: it.id, at: num(it.at), status: it.status === "running" ? "failed" : it.status, text: it.text, steps: num(it.steps), ...(it.error ? { error: it.error } : {}) };
    case "error":
      return { kind: "error", id: it.id, text: it.text };
    case "checkpoint":
      return it;
  }
}

function cleanChange(v: unknown): SharedChange | null {
  if (!isObj(v) || typeof v.path !== "string") return null;
  const path = projectPath(cleanText(v.path, []));
  if (!inProject(path)) return null;
  const out: SharedChange = { path, added: num(v.added), removed: num(v.removed) };
  if (typeof v.diff === "string") {
    const lines = cleanText(v.diff, []).split("\n");
    out.diff = lines.slice(0, SESSION_SHARE_LIMITS.diffLines).join("\n");
    if (v.cut === true || lines.length > SESSION_SHARE_LIMITS.diffLines) out.cut = true;
  }
  return out;
}

/**
 * A shared session as the server keeps it, from a request body: refused whole (`SharedSessionError`) when it isn't one or
 * is too big; otherwise stripped again with the same rules (secrets, file contents, command output, home folders), with
 * only the fields the share page shows. A diff is kept only when the body says the person chose to share them.
 */
export function cleanSharedSession(raw: unknown): SharedSessionContent {
  if (!isObj(raw) || raw.format !== SHARE_FORMAT) throw new SharedSessionError("Not a shared Code session.");
  if (JSON.stringify(raw).length > SESSION_SHARE_LIMITS.bytes) throw new SharedSessionError("too-large");
  if (!Array.isArray(raw.items) || !raw.items.every(validItem)) throw new SharedSessionError("The session is damaged.");
  const items = withoutCheckpoints(raw.items as AgentItem[]).map((it) => publicItem(cleanItem(it, [])));
  const ids = new Set(tools(items).map((t) => t.id));
  const diffs = raw.diffs === true;
  const changes: Record<string, SharedChange[]> = {};
  if (isObj(raw.changes))
    for (const [id, list] of Object.entries(raw.changes)) {
      if (!ids.has(id) || !Array.isArray(list)) continue;
      const clean = list.map(cleanChange).filter((c): c is SharedChange => !!c).map((c) => (diffs ? c : { path: c.path, added: c.added, removed: c.removed }));
      if (clean.length) changes[id] = clean;
    }
  const title = typeof raw.title === "string" ? cleanText(raw.title, []).trim().slice(0, SESSION_SHARE_LIMITS.title) : "";
  return {
    format: SHARE_FORMAT,
    title,
    createdAt: num(raw.createdAt),
    updatedAt: num(raw.updatedAt),
    ...(typeof raw.model === "string" && raw.model ? { model: cleanText(modelName(raw.model), []).slice(0, 100) } : {}),
    items,
    changes,
    diffs,
  };
}
