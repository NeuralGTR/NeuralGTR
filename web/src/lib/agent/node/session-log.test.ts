import { appendFile, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import type { AgentItem } from "../loop";
import type { CodeSession } from "../protocol";
import { fileStore } from "./file-store";
import { nextWrite, readLog, replayLog, type Written } from "./session-log";

const you = (id: string, text: string): AgentItem => ({ kind: "user", id, text, at: 0 });
const reply = (id: string, text: string): AgentItem => ({ kind: "assistant", id, text, calls: [], at: 0 });
const session = (items: AgentItem[], over: Partial<CodeSession> = {}): CodeSession => ({ id: "s1", projectId: "p", title: "t", createdAt: 0, updatedAt: 0, items, todos: [], mode: "ask", ...over });

describe("session logs", () => {
  // The contract: replaying the log after any series of saves gives exactly the last session saved.
  it("rebuilds the last save from the log after adds, edits, inserts, drops and field changes", () => {
    const saves = [
      session([you("1", "go")]),
      session([you("1", "go"), reply("2", "Lo")], { title: "Fix it" }),
      session([you("1", "go"), reply("2", "Looking.")], { title: "Fix it" }),
      // An item put before another (an instructions note before the message).
      session([you("1", "go"), reply("2", "Looking."), you("n", "note"), you("3", "next")], { title: "Fix it" }),
      // A rewind drops items; a goal is set; the title is kept.
      session([you("1", "go"), you("3", "next")], { title: "Fix it", goal: { status: "working", objective: "x", round: 1, quiet: 0 } }),
      // A field removed.
      session([you("1", "go"), you("3", "next"), reply("4", "ok")], { title: "Fix it" }),
    ];
    let log = "";
    let w: Written | undefined;
    for (const s of saves) {
      const next = nextWrite(w, s, 0);
      log = next.restart ? next.text : log + next.text;
      w = next.written;
      expect(replayLog(log)).toEqual(s);
    }
    // Only the first save wrote the whole session; the rest appended what changed.
    expect(readLog(log).map((e) => e.t)).toEqual(["snapshot", "item", "meta", "item", "item", "item", "drop", "meta", "item", "meta"]);
    expect(nextWrite(w, saves.at(-1)!, 0).text).toBe("");
  });

  it("starts over with a snapshot once the log is much longer than the session", () => {
    let w: Written | undefined;
    let restarts = 0;
    for (let k = 0; k < 400; k++) {
      const next = nextWrite(w, session([reply("r", "x".repeat(2000 + k))]), 0);
      if (next.restart) restarts++;
      w = next.written;
    }
    expect(restarts).toBeGreaterThan(1);
    expect(w!.bytes).toBeLessThan(1_200_000);
  });

  it("ignores a last line cut off by a crash, and a log that doesn't start with a snapshot", () => {
    const first = nextWrite(undefined, session([you("1", "go")]), 0);
    const second = nextWrite(first.written, session([you("1", "go"), reply("2", "Done.")]), 0);
    expect(replayLog(first.text + second.text.slice(0, -10))).toEqual(session([you("1", "go")]));
    expect(replayLog(second.text)).toBeNull();
  });

  it("stores sessions as logs, moves an old whole-file session over on its next save, and deletes both", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ngtr-log-store-"));
    await writeFile(path.join(dir, "s1.json"), JSON.stringify(session([you("1", "old")])));
    const store = fileStore(dir, { log: true });
    expect((await store.loadAll())[0].items).toEqual([you("1", "old")]);
    await store.put(session([you("1", "old"), reply("2", "Hi")]));
    await store.put(session([you("1", "old"), reply("2", "Hi there.")]));
    expect(await readdir(dir)).toContain("s1.log");
    expect(await readdir(dir)).not.toContain("s1.json");
    // Each save appended to the log; a crash's half line at the end doesn't lose the saves before it.
    await appendFile(path.join(dir, "s1.log"), '{"t":"item","at":0,"item":{"ki');
    const reopened = fileStore(dir, { log: true });
    expect((await reopened.loadAll())[0].items).toEqual([you("1", "old"), reply("2", "Hi there.")]);
    // The next save starts the log over instead of appending to the torn line.
    await reopened.put(session([you("1", "old"), reply("2", "Hi there."), you("3", "more")]));
    expect(readLog(await readFile(path.join(dir, "s1.log"), "utf8")).map((e) => e.t)).toEqual(["snapshot"]);
    expect((await fileStore(dir, { log: true }).loadAll())[0].items).toHaveLength(3);
    // With the flag off again, the next save moves it back to a whole file.
    const off = fileStore(dir);
    await off.loadAll();
    await off.put(session([you("1", "old")]));
    expect((await readdir(dir)).filter((n) => n.startsWith("s1"))).toEqual(["s1.json"]);
    await reopened.delete("s1");
    expect((await readdir(dir)).filter((n) => n.startsWith("s1"))).toEqual([]);
  });

  it("keeps the newest of two saves that come right after each other, also when the older one takes longer to write", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ngtr-store-"));
    const store = fileStore(dir);
    await store.put(session([]));
    await Promise.all([store.put(session([reply("1", "x".repeat(30_000_000))])), store.put(session([you("2", "newest")]))]);
    expect((await store.loadAll())[0].items).toEqual([you("2", "newest")]);
  });
});
