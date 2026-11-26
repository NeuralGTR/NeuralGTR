/**
 * The full-text index of Code sessions (docs/product/agent-host.md#sessions-on-disk), kept next to the session files
 * as `index.db` (SQLite FTS5 through Node's built-in `node:sqlite`). One row per session, with the same fields the
 * in-memory search looks in (lib/agent/session-search.ts `searchParts`), so the agent's `search_sessions` tool ranks
 * by relevance (BM25, title first) and matches word starts ("deploy" finds "deployment") without reading every session.
 *
 * The index is a cache: it is rebuilt from the session files when they load, a session whose `updatedAt` hasn't changed
 * isn't written again, and any SQLite error turns it off for this run (`search` then returns null and the caller
 * searches in memory). Several `ngtr` processes may share it: SQLite's locking keeps it whole.
 */

import path from "node:path";

import type { CodeSession } from "../protocol";
import { searchParts, words, type HitField } from "../session-search";

type Sqlite = typeof import("node:sqlite");
type Db = InstanceType<Sqlite["DatabaseSync"]>;

export interface IndexHit {
  id: string;
  field: HitField;
  snippet: string;
}

export interface SessionIndex {
  /** Brings the index in line with these sessions (every session the store has): adds, updates and drops rows. */
  sync(sessions: readonly CodeSession[]): void;
  put(s: CodeSession): void;
  remove(id: string): void;
  /** Sessions of `projectId` with every word of `query` (each as a word start), best first; null when the index is off. */
  search(query: string, projectId: string, limit: number): IndexHit[] | null;
  close(): void;
}

const FIELDS: HitField[] = ["title", "file", "you", "agent"];
// Marks a matched word in a snippet, to tell which field matched; never in session text the user can type.
const MARK = "\u0001";

/** `query` as an FTS5 expression: each word quoted (so nothing in it is FTS syntax) and matched as a word start. */
export function ftsQuery(query: string): string {
  return words(query)
    .map((w) => `"${w.replaceAll('"', '""')}"*`)
    .join(" ");
}

export function sessionIndex(dir: string): SessionIndex {
  let db: Db | null = null;
  try {
    // A Node without node:sqlite (before 22.13) simply has no index.
    const sqlite = process.getBuiltinModule?.("node:sqlite") as Sqlite | undefined;
    if (sqlite) {
      db = new sqlite.DatabaseSync(path.join(dir, "index.db"));
      db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 2000;
        CREATE VIRTUAL TABLE IF NOT EXISTS sessions USING fts5(id UNINDEXED, project UNINDEXED, title, file, you, agent, tokenize = 'unicode61 remove_diacritics 2');
        CREATE TABLE IF NOT EXISTS indexed (id TEXT PRIMARY KEY, updated INTEGER NOT NULL);
      `);
    }
  } catch {
    db = null;
  }
  // Any failure later turns the index off for this run rather than breaking a save or a search.
  const guard = <T>(fn: (d: Db) => T, fallback: T): T => {
    if (!db) return fallback;
    try {
      return fn(db);
    } catch {
      try {
        db.close();
      } catch {
        // already closed
      }
      db = null;
      return fallback;
    }
  };
  const write = (d: Db, s: CodeSession) => {
    const known = d.prepare("SELECT updated FROM indexed WHERE id = ?").get(s.id) as { updated: number } | undefined;
    if (known?.updated === s.updatedAt) return;
    const by: Record<HitField, string[]> = { title: [], file: [], you: [], agent: [] };
    for (const p of searchParts(s)) by[p.field].push(p.text);
    d.prepare("DELETE FROM sessions WHERE id = ?").run(s.id);
    d.prepare("INSERT INTO sessions (id, project, title, file, you, agent) VALUES (?, ?, ?, ?, ?, ?)").run(
      s.id,
      s.projectId,
      ...FIELDS.map((f) => by[f].join("\n")),
    );
    d.prepare("INSERT INTO indexed (id, updated) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET updated = excluded.updated").run(s.id, s.updatedAt);
  };
  const drop = (d: Db, id: string) => {
    d.prepare("DELETE FROM sessions WHERE id = ?").run(id);
    d.prepare("DELETE FROM indexed WHERE id = ?").run(id);
  };
  const inTransaction = (d: Db, fn: () => void) => {
    d.exec("BEGIN IMMEDIATE");
    try {
      fn();
      d.exec("COMMIT");
    } catch (e) {
      d.exec("ROLLBACK");
      throw e;
    }
  };

  return {
    sync(sessions) {
      guard((d) => {
        const keep = new Set(sessions.map((s) => s.id));
        const old = (d.prepare("SELECT id FROM indexed").all() as { id: string }[]).map((r) => r.id).filter((id) => !keep.has(id));
        inTransaction(d, () => {
          for (const id of old) drop(d, id);
          for (const s of sessions) write(d, s);
        });
      }, undefined);
    },
    put(s) {
      guard((d) => inTransaction(d, () => write(d, s)), undefined);
    },
    remove(id) {
      guard((d) => inTransaction(d, () => drop(d, id)), undefined);
    },
    search(query, projectId, limit) {
      const match = ftsQuery(query);
      if (!match) return [];
      return guard((d) => {
        // Columns 2–5 are title, file, you, agent; a title match weighs most, the agent's replies least.
        const snippets = FIELDS.map((_, i) => `snippet(sessions, ${i + 2}, '${MARK}', '', '…', 24) AS s${i}`).join(", ");
        const rows = d
          .prepare(`SELECT id, ${snippets} FROM sessions WHERE sessions MATCH ? AND project = ? ORDER BY bm25(sessions, 0, 0, 10, 5, 2, 1) LIMIT ?`)
          .all(match, projectId, limit) as Record<string, string>[];
        return rows.map((r) => {
          const i = Math.max(0, FIELDS.findIndex((_, j) => r[`s${j}`]?.includes(MARK)));
          const field = FIELDS[i];
          return { id: r.id, field, snippet: field === "title" ? "" : (r[`s${i}`] ?? "").replaceAll(MARK, "").replace(/\s+/g, " ").trim() };
        });
      }, null);
    },
    close() {
      guard((d) => d.close(), undefined);
      db = null;
    },
  };
}
