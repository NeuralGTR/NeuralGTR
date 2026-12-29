/**
 * `ngtr session …` and `ngtr models` as text (docs/product/code.md#ngtr-for-scripts): the saved sessions as a
 * table, picking one by an id or its start, `--model` with its variant, and session files written and read back.
 */

import type { ModelInfo } from "@/lib/chat/api-client";
import { mainAgents, MODEL_VARIANTS, resolveAgents, splitModel, type AgentFile } from "@/lib/agent/agents";
import type { CodeSession } from "@/lib/agent/protocol";
import { exportSession, importSession, SESSION_FORMAT, SessionFileError } from "@/lib/agent/session-export";
import { shareSession } from "@/lib/agent/session-share";
import { priceLabel, shortTokens } from "@/lib/models/catalog";
import { modelTitle } from "@/lib/models/model-strengths";
import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";

const say = translator("ngtr.sessions", ngtrLocale);

/** A session by its id or the start of it; null when none or more than one match. */
export function findSession(list: readonly CodeSession[], id: string): CodeSession | null {
  const exact = list.find((s) => s.id === id);
  if (exact) return exact;
  const hits = list.filter((s) => s.id.startsWith(id));
  return hits.length === 1 ? hits[0] : null;
}

const ago = (ms: number, now: number) => {
  const m = Math.round((now - ms) / 60_000);
  if (m < 1) return say("justNow");
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
};

/** The sessions newest first: id, when, messages, title (and the folder with `--all`). Archived ones only when asked. */
export function sessionsText(list: readonly CodeSession[], opts: { archived: boolean; folders?: Record<string, string>; now: number }): string {
  const shown = list.filter((s) => (opts.archived ? s.archived : !s.archived)).sort((a, b) => b.updatedAt - a.updatedAt);
  if (!shown.length) return opts.archived ? say("noArchivedSessions") : say("noSessionsYet");
  const rows = shown.map((s) => {
    const msgs = s.items.filter((it) => it.kind === "user" && !it.auto).length;
    return [s.id.slice(0, 10), ago(s.updatedAt, opts.now), `${msgs} msg`, ...(opts.folders ? [opts.folders[s.projectId] ?? s.projectId.slice(0, 8)] : []), s.title.replace(/\s+/g, " ").slice(0, 60)];
  });
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  return `${rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i]))).join("  ")).join("\n")}\n`;
}

/** ngtr's own export format before it used the app's (2026-11-28): a list of whole sessions. Still read. */
const OLD_FORMAT = "neuralgtr-code-sessions/v1";

/**
 * `ngtr session export`: the app's session file (lib/agent/session-export.ts, `neuralgtr-code-session/v1`), so the
 * app's **Import a session…** opens it. `strip`: secrets, file contents and paths removed, `root` (the session's
 * folder) becomes `<project>`.
 */
export const exportText = (s: CodeSession, o: { strip: boolean; root: string; now: number }) => `${JSON.stringify(exportSession(s, { strip: o.strip, roots: [o.root], now: o.now }), null, 2)}\n`;

/**
 * `ngtr session share`: what `POST /api/shared-sessions` gets, the same stripped copy the app's **Share link…** sends
 * (lib/agent/session-share.ts; docs/product/sharing.md#code-session-links). `root`: the session's folder, replaced by
 * `<project>`. `diffs`: the changed lines go too.
 */
export const shareBody = (s: CodeSession, o: { root: string; diffs: boolean }) => ({ source: s.id, session: shareSession(s, { roots: [o.root], diffs: o.diffs }) });

/**
 * Sessions read back from a file (`ngtr session import`), each a new session in `projectId` with a new id: the app's
 * session file, or ngtr's older export (a list of sessions, `{"format": "neuralgtr-code-sessions/v1", "sessions"}`, or
 * one bare session). Every session goes through the app's import checks; a file that fails them is refused whole.
 */
export function readSessionFile(text: string, projectId: string, now: number): CodeSession[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new SessionFileError(say("thatIsnTJsonA"));
  }
  const format = data && typeof data === "object" && !Array.isArray(data) ? (data as { format?: unknown }).format : undefined;
  if (format === SESSION_FORMAT) return [importSession(text, projectId, now)];
  if (format !== undefined && format !== OLD_FORMAT) throw new SessionFileError(say("thatIsnTANeuralgtr"));
  const sessions = (data as { sessions?: unknown }).sessions;
  const list: unknown[] = Array.isArray(data) ? data : Array.isArray(sessions) ? sessions : [data];
  return list.map((session, i) => {
    try {
      return importSession(JSON.stringify({ format: SESSION_FORMAT, session }), projectId, now);
    } catch (e) {
      throw new SessionFileError(say("sessionInTheFile", { value: i + 1, value2: e instanceof Error ? e.message : String(e) }));
    }
  });
}

/**
 * `--model` as typed: an id as listed, or a provider's own model name (`ext:<connection>:<name>` is matched by its end),
 * with an optional `#variant` (`gpt-x#deep`, docs/product/code.md#model-variants) split off the way the agent host
 * splits it. An id listed with a `#` in it is taken whole. An unknown variant is an error, not ignored.
 */
export function pickModel(models: readonly ModelInfo[], asked: string): { model: string; variant?: string } | { error: string } {
  if (models.some((m) => m.id === asked)) return { model: asked };
  const { model: name, variant } = splitModel(asked);
  if (variant !== undefined && !Object.hasOwn(MODEL_VARIANTS, variant)) return { error: say("thereIsNoModelVariant", { variant, asked, value: Object.keys(MODEL_VARIANTS).join(", ") }) };
  const id = (models.find((m) => m.id === name) ?? models.find((m) => m.id.endsWith(`:${name}`)))?.id ?? name;
  return variant ? { model: id, variant } : { model: id };
}

/**
 * `--agent <name>` (docs/product/code.md#custom-agents): one of the main agents in this project's
 * `.neuralgtr/agents/` or yours, read as the agent host reads them. An unknown name is an error before anything runs,
 * where the host would run the turn as the default agent with a note.
 */
export function pickAgent(files: readonly AgentFile[], asked: string): { agent: string } | { error: string } {
  const names = mainAgents(resolveAgents(files).agents).map((a) => a.name);
  if (names.includes(asked)) return { agent: asked };
  return { error: say("noSuchAgent", { asked, count: names.length, value: names.join(", ") }) };
}

/** `ngtr models`: id, provider, window and price per million tokens. */
export function modelsText(list: readonly ModelInfo[]): string {
  if (!list.length) return say("noModels");
  // The id first (what --model takes), then the name the app shows for it when that says more.
  const rows = list.map((m) => [
    m.id,
    modelTitle(m) === m.id ? "" : modelTitle(m),
    m.provider?.label ?? "NeuralGTR",
    m.context_length ? shortTokens(m.context_length) : "",
    m.pricing ? `${priceLabel(m.pricing).label} per M` : "",
    m.vision ? "vision" : "",
  ]);
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  return `${rows.map((r) => r.map((c, i) => c.padEnd(widths[i])).join("  ").trimEnd()).join("\n")}\n`;
}
