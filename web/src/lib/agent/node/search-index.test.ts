import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import type { AgentItem } from "../loop";
import type { CodeSession } from "../protocol";
import { fileStore } from "./file-store";
import { ftsQuery, sessionIndex } from "./search-index";

const session = (id: string, title: string, items: AgentItem[], extra: Partial<CodeSession> = {}): CodeSession => ({
  id,
  projectId: "p",
  title,
  createdAt: 0,
  updatedAt: 1,
  items,
  todos: [],
  mode: "ask",
  ...extra,
});
const you = (text: string): AgentItem => ({ kind: "user", id: `u${text.length}`, text, at: 0 });
const agent = (text: string): AgentItem => ({ kind: "assistant", id: `a${text.length}`, text, calls: [], at: 0 });
const dir = () => mkdtemp(path.join(os.tmpdir(), "ngtr-index-"));

describe("session index", () => {
  it("finds word starts across fields, title matches first, only in the project, and says where it matched", async () => {
    const index = sessionIndex(await dir());
    index.sync([
      session("a", "Fix the login page", [you("the deploy is broken"), agent("I changed the deployment script.")]),
      session("b", "Deploy to staging", [you("ship it")]),
      session("c", "Deploy elsewhere", [], { projectId: "other" }),
      session("d", "Café menu", [agent("Updated the résumé page.")]),
    ]);
    const hits = index.search("deploy", "p", 10)!;
    expect(hits.map((h) => h.id)).toEqual(["b", "a"]);
    expect(hits[0]).toEqual({ id: "b", field: "title", snippet: "" });
    expect(hits[1].field).toBe("you");
    expect(hits[1].snippet).toContain("the deploy is broken");
    // Every word must be somewhere in the session, not in one field; accents don't matter.
    expect(index.search("login deployment", "p", 10)!.map((h) => h.id)).toEqual(["a"]);
    expect(index.search("resume cafe", "p", 10)!.map((h) => h.id)).toEqual(["d"]);
    expect(index.search("nothing-like-this", "p", 10)).toEqual([]);
    index.close();
  });

  it("treats the query as words, never as FTS syntax", () => {
    expect(ftsQuery('a" OR "b NEAR(x')).toBe('"a"""* "or"* """b"* "near(x"*');
    expect(ftsQuery("   ")).toBe("");
  });

  it("follows the store: changed sessions are reindexed, deleted ones dropped, and it survives a reload", async () => {
    const d = await dir();
    const store = fileStore(d);
    await store.loadAll();
    await store.put(session("a", "Old title", []));
    expect(store.search!("old", "p", 5)!.map((h) => h.id)).toEqual(["a"]);
    await store.put(session("a", "New title", [], { updatedAt: 2 }));
    expect(store.search!("old", "p", 5)).toEqual([]);
    await store.put(session("b", "Another title", []));
    await store.delete("b");
    expect(store.search!("title", "p", 5)!.map((h) => h.id)).toEqual(["a"]);
    // A second store on the same folder (another ngtr) rebuilds from the files and agrees.
    const again = fileStore(d);
    await again.loadAll();
    expect(again.search!("new", "p", 5)!.map((h) => h.id)).toEqual(["a"]);
  });

  it("is a cache: an unusable index file leaves search to memory instead of failing", async () => {
    const d = await dir();
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path.join(d, "index.db"), "not a database");
    const store = fileStore(d);
    await store.loadAll();
    await store.put(session("a", "Something", []));
    expect(store.search!("something", "p", 5)).toBeNull();
  });
});
