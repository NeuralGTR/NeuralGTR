import { describe, expect, it } from "vitest";

import type { RepoFiles, SearchResult } from "./local-models";
import { IDLE, openRepo, resultsOf, searchedQuery, searching, transition, type SearchEvent, type SearchState } from "./local-search-machine";

const result = (repo: string): SearchResult => ({ repo, engine: "llama", downloads: 1, likes: 0, gated: false, params: 6e8, updated: null, size: 4e8, fit: null });
const files = (repo: string): RepoFiles => ({ repo, engine: "llama", gated: false, pick: "m-Q8_0.gguf", quants: [] });
const run = (events: SearchEvent[], from: SearchState = IDLE) => events.reduce(transition, from);

describe("local model search", () => {
  it("searches, finds and opens a result's sizes", () => {
    const s = run([
      { type: "search", query: " qwen ", attempt: 1 },
      { type: "found", attempt: 1, results: [result("a/b")] },
      { type: "open", repo: "a/b", attempt: 2 },
      { type: "files", attempt: 2, files: files("a/b") },
    ]);
    expect(s).toEqual({ status: "results", query: "qwen", results: [result("a/b")], open: { status: "ready", repo: "a/b", files: files("a/b") } });
    expect(openRepo(s)).toBe("a/b");
    expect(transition(s, { type: "close" })).toMatchObject({ open: null });
  });
  it("ignores an older search's answer that arrives after a newer search started", () => {
    const s = run([
      { type: "search", query: "qw", attempt: 1 },
      { type: "search", query: "qwen", attempt: 2 },
      { type: "found", attempt: 1, results: [result("old/one")] },
    ]);
    expect(searching(s)).toBe(true);
    expect(searchedQuery(s)).toBe("qwen");
    expect(resultsOf(transition(s, { type: "found", attempt: 2, results: [result("new/one")] })).map((r) => r.repo)).toEqual(["new/one"]);
  });
  it("ends a failed or timed-out search in a state that says so", () => {
    const s = run([
      { type: "search", query: "x", attempt: 1 },
      { type: "searchFailed", attempt: 1, error: "offline" },
    ]);
    expect(s).toEqual({ status: "failed", query: "x", error: "offline" });
    expect(transition(s, { type: "searchFailed", attempt: 1, error: "again" })).toBe(s);
  });
  it("clears on an empty query, and stays idle on another", () => {
    const s = run([{ type: "search", query: "x", attempt: 1 }, { type: "search", query: "  ", attempt: 2 }]);
    expect(s).toBe(IDLE);
    expect(transition(s, { type: "search", query: "", attempt: 3 })).toBe(s);
  });
  it("keeps only the latest opened result's files, and its failure", () => {
    const base = run([{ type: "search", query: "q", attempt: 1 }, { type: "found", attempt: 1, results: [result("a/b"), result("c/d")] }]);
    const s = run([{ type: "open", repo: "a/b", attempt: 2 }, { type: "open", repo: "c/d", attempt: 3 }, { type: "files", attempt: 2, files: files("a/b") }], base);
    expect(s).toMatchObject({ open: { status: "loading", repo: "c/d" } });
    expect(transition(s, { type: "filesFailed", attempt: 3, error: "gone" })).toMatchObject({ open: { status: "failed", repo: "c/d", error: "gone" } });
    expect(transition(base, { type: "open", repo: "not/listed", attempt: 4 })).toBe(base);
  });
});
