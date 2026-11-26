import { describe, expect, it } from "vitest";

import type { AgentItem } from "./loop";
import { lookupsState, lookupsSummary, sessionAsMessages, transcriptEntries } from "./transcript";

type Tool = Extract<AgentItem, { kind: "tool" }>;
const tool = (id: string, name: string, args: Record<string, unknown> = {}, status: Tool["status"] = "done"): Tool => ({
  kind: "tool",
  id,
  callId: id,
  name,
  args,
  status,
  output: "",
});
const said = (id: string, text: string, streaming = false): AgentItem => ({ kind: "assistant", id, text, calls: [], at: 0, streaming });
const user = (id: string, text: string): AgentItem => ({ kind: "user", id, text, at: 0 });
const shape = (items: AgentItem[]) => transcriptEntries(items).map((e) => (e.kind === "lookups" ? `lookups:${e.tools.map((t) => t.id).join(",")}` : e.item.id));

describe("a quieter transcript", () => {
  it("folds two or more lookups in a row, across messages that only made calls", () => {
    const items = [user("u", "fix it"), said("a1", ""), tool("r1", "read_file", { path: "a.ts" }), said("a2", ""), tool("g1", "grep", { pattern: "x" }), tool("e1", "edit_file", { path: "a.ts" })];
    // a1 comes before the run starts: it stays an item, which shows nothing.
    expect(shape(items)).toEqual(["u", "a1", "lookups:r1,g1", "e1"]);
  });

  it("keeps a single lookup, edits, commands and calls waiting for you as their own cards", () => {
    expect(shape([tool("r1", "read_file"), tool("c1", "run_command"), tool("r2", "read_file")])).toEqual(["r1", "c1", "r2"]);
    expect(shape([tool("r1", "read_file"), tool("f1", "fetch_url", {}, "waiting")])).toEqual(["r1", "f1"]);
  });

  it("ends a run at anything the user sees: text from the agent, or a reply still streaming", () => {
    expect(shape([tool("r1", "read_file"), said("a", "Found it."), tool("r2", "read_file")])).toEqual(["r1", "a", "r2"]);
    expect(shape([tool("r1", "read_file"), tool("r2", "read_file"), said("a", "", true)])).toEqual(["lookups:r1,r2", "a"]);
    // A message with only calls and a lone lookup stay as they were, at their places.
    expect(transcriptEntries([said("a", ""), tool("r1", "read_file")]).map((e) => e.kind === "item" && e.index)).toEqual([0, 1]);
  });

  it("says what the run did, and what the running call does", () => {
    const run = [tool("1", "read_file"), tool("2", "read_file"), tool("3", "grep"), tool("3b", "glob"), tool("4", "web_search"), tool("5", "list_dir")];
    expect(lookupsSummary(run)).toBe("Read 2 files, searched twice, listed 1 folder, searched the web once");
    expect(lookupsState([...run, tool("6", "read_file", { path: "lib/x.ts" }, "running"), tool("7", "grep", {}, "error")])).toEqual({ failed: 1, running: "Read lib/x.ts" });
  });
});

describe("the session for a side question", () => {
  it("is what was said, plans and one line per call, with neighbours of one role joined", () => {
    const items: AgentItem[] = [
      user("u", "add a test"),
      { kind: "user", id: "n", text: "(Sent by NeuralGTR Code, not the user.) save files", at: 0, auto: "file-nudge" },
      said("a", "Looking."),
      tool("r", "read_file", { path: "a.ts" }),
      tool("c", "run_command", { command: "npm test" }, "error"),
      { kind: "plan", id: "p", plan: "1. write it", status: "proposed" },
      { kind: "checkpoint", id: "k", snapshot: "s", at: 0, label: "x" },
      user("u2", "go"),
    ];
    expect(sessionAsMessages(items)).toEqual([
      { role: "user", content: "add a test" },
      { role: "assistant", content: "Looking.\n\n[Read a.ts]\n\n[npm test (failed)]\n\nPlan:\n1. write it" },
      { role: "user", content: "go" },
    ]);
  });
});
