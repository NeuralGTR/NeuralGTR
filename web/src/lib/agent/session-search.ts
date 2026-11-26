/**
 * Finding past work across Code sessions (docs/product/desktop.md#finding-past-work): the sidebar's **Search
 * sessions** and the agent's `search_sessions` tool both use this. A session matches when every word of the query is
 * in its title, your messages, the agent's replies or the paths of the files it changed.
 */

import { toolEdits, type AgentItem } from "./loop";
import type { CodeSession } from "./protocol";

export type HitField = "title" | "you" | "agent" | "file";

export interface SessionHit {
  session: CodeSession;
  /** Where the best match is, and the text around it. */
  field: HitField;
  snippet: string;
}

/** Every file a session changed (its subagents' too), in the order first changed. */
export function sessionFiles(items: readonly AgentItem[]): string[] {
  const out = new Set<string>();
  const walk = (list: readonly AgentItem[]) => {
    for (const it of list) {
      if (it.kind !== "tool") continue;
      for (const e of toolEdits(it)) out.add(e.path || String(it.args.path ?? ""));
      if (it.sub) walk(it.sub);
    }
  };
  walk(items);
  out.delete("");
  return [...out];
}

export interface SearchPart {
  field: HitField;
  text: string;
}

/** What a search looks in: the title, the files it changed, your messages and the agent's replies (also what the index keeps). */
export function searchParts(s: CodeSession): SearchPart[] {
  return [
    { field: "title", text: s.title },
    ...sessionFiles(s.items).map((f): SearchPart => ({ field: "file", text: f })),
    ...s.items.flatMap((it): SearchPart[] =>
      it.kind === "user" && !it.auto ? [{ field: "you", text: it.command ?? it.text }] : it.kind === "assistant" && it.text ? [{ field: "agent", text: it.text }] : [],
    ),
  ];
}

export const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

function around(text: string, at: number, length: number): string {
  const flat = text.replace(/\s+/g, " ");
  const start = Math.max(0, at - 40);
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + length).trim()}${start + length < flat.length ? "…" : ""}`;
}

/**
 * Sessions matching `query`, best first: title matches, then file paths, then messages; newer first within each.
 * An empty query matches nothing.
 */
export function searchSessions(sessions: readonly CodeSession[], query: string, limit = 50): SessionHit[] {
  const terms = words(query);
  if (!terms.length) return [];
  const rank: Record<HitField, number> = { title: 0, file: 1, you: 2, agent: 3 };
  const hits: SessionHit[] = [];
  for (const s of sessions) {
    const parts = searchParts(s);
    const all = parts.map((p) => p.text.toLowerCase()).join("\n");
    if (!terms.every((t) => all.includes(t))) continue;
    // The best part: the one with the most terms, then by field.
    let best = parts[0];
    let bestCount = -1;
    for (const p of parts) {
      const lower = p.text.toLowerCase();
      const n = terms.filter((t) => lower.includes(t)).length;
      if (n > bestCount || (n === bestCount && rank[p.field] < rank[best.field])) [best, bestCount] = [p, n];
    }
    const at = best.text.replace(/\s+/g, " ").toLowerCase().indexOf(terms.find((t) => best.text.toLowerCase().includes(t)) ?? "");
    hits.push({ session: s, field: best.field, snippet: best.field === "title" ? "" : around(best.text, Math.max(0, at), 140) });
  }
  return hits.sort((a, b) => rank[a.field] - rank[b.field] || b.session.updatedAt - a.session.updatedAt).slice(0, limit);
}

/** The `search_sessions` tool's answer for the agent: each hit with its date, files and how it ended. */
export function sessionSearchReport(hits: readonly SessionHit[], query: string): string {
  if (!hits.length) return `No earlier sessions in this project match "${query}".`;
  return hits
    .map((h, i) => {
      const s = h.session;
      const files = sessionFiles(s.items);
      const last = s.items.findLast((it) => it.kind === "assistant" && !!it.text.trim());
      return [
        `${i + 1}. "${s.title}" (${new Date(s.updatedAt).toISOString().slice(0, 10)}${s.branch ? `, branch ${s.branch}` : ""}${s.archived ? ", archived" : ""})`,
        h.snippet ? `   Match (${h.field === "you" ? "the user" : h.field === "agent" ? "the agent" : "a file"}): ${h.snippet}` : "",
        files.length ? `   Changed: ${files.slice(0, 12).join(", ")}${files.length > 12 ? ` and ${files.length - 12} more` : ""}` : "",
        last?.kind === "assistant" ? `   Last reply: ${around(last.text, 0, 400)}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");
}
