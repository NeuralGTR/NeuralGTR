/**
 * `ngtr session …` and `ngtr models` as text (docs/product/desktop.md#ngtr-for-scripts): the saved sessions as a
 * table, picking one by an id or its start, and the JSON a session is exported as and read back from.
 */

import type { ModelInfo } from "@/lib/chat/api-client";
import type { CodeSession } from "@/lib/agent/protocol";

/** A session by its id or the start of it; null when none or more than one match. */
export function findSession(list: readonly CodeSession[], id: string): CodeSession | null {
  const exact = list.find((s) => s.id === id);
  if (exact) return exact;
  const hits = list.filter((s) => s.id.startsWith(id));
  return hits.length === 1 ? hits[0] : null;
}

const ago = (ms: number, now: number) => {
  const m = Math.round((now - ms) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
};

/** The sessions newest first: id, when, messages, title (and the folder with `--all`). Archived ones only when asked. */
export function sessionsText(list: readonly CodeSession[], opts: { archived: boolean; folders?: Record<string, string>; now: number }): string {
  const shown = list.filter((s) => (opts.archived ? s.archived : !s.archived)).sort((a, b) => b.updatedAt - a.updatedAt);
  if (!shown.length) return opts.archived ? "No archived sessions.\n" : "No sessions yet.\n";
  const rows = shown.map((s) => {
    const msgs = s.items.filter((it) => it.kind === "user" && !it.auto).length;
    return [s.id.slice(0, 10), ago(s.updatedAt, opts.now), `${msgs} msg`, ...(opts.folders ? [opts.folders[s.projectId] ?? s.projectId.slice(0, 8)] : []), s.title.replace(/\s+/g, " ").slice(0, 60)];
  });
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  return `${rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i]))).join("  ")).join("\n")}\n`;
}

export const EXPORT_FORMAT = "neuralgtr-code-sessions/v1";

export const exportJson = (sessions: CodeSession[]) => `${JSON.stringify({ format: EXPORT_FORMAT, sessions }, null, 2)}\n`;

/**
 * Sessions read back from an export (or a bare session, or a list of them), checked at the door: each needs an id, a
 * title and its items. They join this folder's project; a running turn's claim is dropped.
 */
export function parseExport(text: string, projectId: string): CodeSession[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("That isn't JSON (an export from ngtr session export, or the app's Export).");
  }
  const list = Array.isArray(data) ? data : data && typeof data === "object" && Array.isArray((data as { sessions?: unknown }).sessions) ? (data as { sessions: unknown[] }).sessions : [data];
  return list.map((raw, i) => {
    const s = raw as Partial<CodeSession>;
    if (!s || typeof s !== "object" || typeof s.id !== "string" || !/^[\w-]{4,80}$/.test(s.id) || !Array.isArray(s.items)) throw new Error(`Session ${i + 1} in the file isn't one (it needs an id and its items).`);
    const now = Date.now();
    const rest = { ...s } as CodeSession;
    for (const k of ["claim", "workProjectId", "lead", "automation"] as const) delete rest[k];
    return { ...rest, projectId, title: typeof s.title === "string" ? s.title : "Imported session", createdAt: Number(s.createdAt) || now, updatedAt: Number(s.updatedAt) || now, todos: Array.isArray(s.todos) ? s.todos : [], mode: s.mode ?? "ask" };
  });
}

/** `ngtr models`: id, provider, window and price per million tokens. */
export function modelsText(list: readonly ModelInfo[]): string {
  if (!list.length) return "No models.\n";
  const rows = list.map((m) => [
    m.id,
    m.provider?.label ?? "NeuralGTR",
    m.context_length ? `${Math.round(m.context_length / 1000)}K` : "",
    m.pricing ? `$${m.pricing.input}/$${m.pricing.output} per M` : "",
    m.vision ? "vision" : "",
  ]);
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  return `${rows.map((r) => r.map((c, i) => c.padEnd(widths[i])).join("  ").trimEnd()).join("\n")}\n`;
}
