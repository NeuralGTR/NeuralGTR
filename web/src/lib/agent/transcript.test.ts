import { describe, expect, it } from "vitest";

import type { AgentItem } from "./loop";
import { describeCall } from "./tools";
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

  it("folds commands with lookups, so a dozen checks in a row take one line", () => {
    const items = [tool("c1", "run_command"), said("a", ""), tool("c2", "run_command", {}, "error"), tool("r1", "read_file"), tool("c3", "run_command")];
    expect(shape(items)).toEqual(["lookups:c1,c2,r1,c3"]);
    expect(lookupsSummary(items.filter((i) => i.kind === "tool"))).toBe("Ran 3 commands, read 1 file");
  });

  it("folds a lone lookup too, into its own line, and keeps edits, background starts and calls waiting for you as cards", () => {
    expect(shape([tool("r1", "read_file"), tool("e1", "edit_file"), tool("r2", "read_file")])).toEqual(["lookups:r1", "e1", "lookups:r2"]);
    expect(shape([tool("c1", "run_command"), tool("b1", "start_background"), tool("c2", "run_command")])).toEqual(["lookups:c1", "b1", "lookups:c2"]);
    expect(shape([tool("r1", "read_file"), tool("c1", "run_command", {}, "waiting")])).toEqual(["lookups:r1", "c1"]);
    expect(lookupsSummary([tool("s", "skill", { name: "browser" })])).toBe(describeCall("skill", { name: "browser" }));
  });

  it("ends a run at anything the user sees: text from the agent, or a reply still streaming", () => {
    expect(shape([tool("r1", "read_file"), said("a", "Found it."), tool("r2", "read_file")])).toEqual(["lookups:r1", "a", "lookups:r2"]);
    expect(shape([tool("r1", "read_file"), tool("r2", "read_file"), said("a", "", true)])).toEqual(["lookups:r1,r2", "a"]);
    // A message with only calls keeps its place before the run.
    expect(transcriptEntries([said("a", ""), tool("r1", "read_file")]).map((e) => (e.kind === "item" ? e.index : e.kind))).toEqual([0, "lookups"]);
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
