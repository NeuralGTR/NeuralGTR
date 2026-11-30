/**
 * Searching Hugging Face for a local model (docs/product/desktop.md#local-models), as a state machine
 * (web/AGENTS.md#lifecycles-are-state-machines). The desktop main process does the fetching (`local-models:search`,
 * `local-models:files`); components/chat/local-models-settings.tsx is the driver (debounce, calls, timeouts).
 *
 * One result at a time can be opened to list its sizes (quantizations).
 */

import type { RepoFiles, SearchResult } from "./local-models";

export type Detail =
  | { status: "loading"; repo: string; attempt: number }
  | { status: "ready"; repo: string; files: RepoFiles }
  | { status: "failed"; repo: string; error: string };

export type SearchState =
  | { status: "idle" }
  | { status: "searching"; query: string; attempt: number }
  | { status: "results"; query: string; results: SearchResult[]; open: Detail | null }
  | { status: "failed"; query: string; error: string };

export type SearchEvent =
  /** The driver sends this once typing pauses; an empty query clears the search. */
  | { type: "search"; query: string; attempt: number }
  | { type: "found"; attempt: number; results: SearchResult[] }
  | { type: "searchFailed"; attempt: number; error: string }
  | { type: "open"; repo: string; attempt: number }
  | { type: "files"; attempt: number; files: RepoFiles }
  | { type: "filesFailed"; attempt: number; error: string }
  | { type: "close" };

export const IDLE: SearchState = { status: "idle" };

export function transition(s: SearchState, e: SearchEvent): SearchState {
  switch (e.type) {
    case "search": {
      const query = e.query.trim();
      if (!query) return s.status === "idle" ? s : IDLE;
      return { status: "searching", query, attempt: e.attempt };
    }
    case "found":
      return s.status === "searching" && s.attempt === e.attempt ? { status: "results", query: s.query, results: e.results, open: null } : s;
    case "searchFailed":
      return s.status === "searching" && s.attempt === e.attempt ? { status: "failed", query: s.query, error: e.error } : s;
    case "open":
      if (s.status !== "results" || !s.results.some((r) => r.repo === e.repo)) return s;
      return { ...s, open: { status: "loading", repo: e.repo, attempt: e.attempt } };
    case "files":
      if (s.status !== "results" || s.open?.status !== "loading" || s.open.attempt !== e.attempt) return s;
      return { ...s, open: { status: "ready", repo: s.open.repo, files: e.files } };
    case "filesFailed":
      if (s.status !== "results" || s.open?.status !== "loading" || s.open.attempt !== e.attempt) return s;
      return { ...s, open: { status: "failed", repo: s.open.repo, error: e.error } };
    case "close":
      return s.status === "results" && s.open ? { ...s, open: null } : s;
  }
}

/** The query the box last searched for (to skip searching the same text twice). */
export const searchedQuery = (s: SearchState) => (s.status === "idle" ? "" : s.query);
export const searching = (s: SearchState) => s.status === "searching";
export const resultsOf = (s: SearchState) => (s.status === "results" ? s.results : []);
export const openRepo = (s: SearchState) => (s.status === "results" ? (s.open?.repo ?? null) : null);
