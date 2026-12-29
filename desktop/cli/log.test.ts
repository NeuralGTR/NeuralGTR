import { mkdtemp, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import type { AgentItem } from "@/lib/agent/loop";
import { fileStore } from "@/lib/agent/node/file-store";
import type { CodeSession } from "@/lib/agent/protocol";

import { followSession, logPrinter } from "./log";

const you = (id: string, text: string): AgentItem => ({ kind: "user", id, text, at: 0 });
const reply = (id: string, text: string): AgentItem => ({ kind: "assistant", id, text, calls: [], at: 0 });
const tool = (id: string, status: "running" | "done" | "error", output = ""): AgentItem =>
  ({ kind: "tool", id, callId: id, name: "run_command", args: { command: "npm test" }, status, output }) as AgentItem;

describe("ngtr log", () => {
  it("prints only what each read adds: messages, reply text as it grows, tool calls once they end", () => {
    const print = logPrinter("text", 0);
    expect(print([you("1", "fix it"), reply("2", "Look")])).toBe("\n› fix it\n\nLook");
    expect(print([you("1", "fix it"), reply("2", "Looking now."), tool("3", "running")])).toBe("ing now.");
    expect(print([you("1", "fix it"), reply("2", "Looking now."), tool("3", "error", "1 failed\nmore")])).toBe("\n  ✗ run_command: 1 failed\n");
    expect(print([you("1", "fix it"), reply("2", "Looking now."), tool("3", "error", "1 failed")])).toBe("");
  });

  it("starts at --from (negative counts from the end) and writes JSON lines for stream-json", () => {
    const items = [you("1", "a"), reply("2", "b"), you("3", "c"), reply("4", "d")];
    expect(logPrinter("text", 2)(items)).toBe("\n› c\n\nd");
    expect(logPrinter("text", -1)(items)).toBe("d");
    expect(logPrinter("text", 99)(items)).toBe("");
    expect(logPrinter("stream-json", 3)(items)).toBe(`${JSON.stringify({ type: "text", id: "4", delta: "d" })}\n`);
  });

  it("follows the session file through atomic saves until stopped", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ngtr-log-"));
    const save = async (items: AgentItem[]) => {
      const s: CodeSession = { id: "s1", projectId: "p", title: "t", createdAt: 0, updatedAt: 0, items, todos: [], mode: "ask" };
      await writeFile(path.join(dir, "s1.json.tmp"), JSON.stringify(s));
      await rename(path.join(dir, "s1.json.tmp"), path.join(dir, "s1.json"));
    };
    await save([you("1", "go")]);
    let out = "";
    const stop = new AbortController();
    const done = followSession(dir, "s1", { format: "text", from: 0, follow: true, write: (t) => (out += t), signal: stop.signal });
    await expect.poll(() => out).toBe("\n› go\n\n");
    await save([you("1", "go"), reply("2", "Done.")]);
    await expect.poll(() => out).toBe("\n› go\n\nDone.");
    stop.abort();
    await done;
  });

  it("replays a session kept as a log and follows what each save appends", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ngtr-log-"));
    const store = fileStore(dir, { log: true });
    const save = (items: AgentItem[]) => store.put({ id: "s1", projectId: "p", title: "t", createdAt: 0, updatedAt: 0, items, todos: [], mode: "ask" });
    await save([you("1", "go"), reply("2", "Lo")]);
    let out = "";
    const stop = new AbortController();
    const done = followSession(dir, "s1", { format: "text", from: 0, follow: true, write: (t) => (out += t), signal: stop.signal });
    await expect.poll(() => out).toBe("\n› go\n\nLo");
    await save([you("1", "go"), reply("2", "Looking."), tool("3", "done")]);
    await expect.poll(() => out).toBe("\n› go\n\nLooking.\n  ✓ run_command\n");
    stop.abort();
    await done;
  });
});
