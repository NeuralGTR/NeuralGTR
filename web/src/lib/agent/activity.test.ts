import { describe, expect, it } from "vitest";

import { sessionActivity, toolActivity } from "./activity";
import type { AgentItem } from "./loop";

const tool = (name: string, args: Record<string, unknown>, status: "running" | "done" = "running", sub?: AgentItem[]): AgentItem => ({
  kind: "tool",
  id: name,
  callId: name,
  name,
  args,
  status,
  output: "",
  sub,
});
const on = { running: true, waiting: false };
const off = { running: false, waiting: false };

describe("what a session is doing", () => {
  it("names the running tool", () => {
    expect(sessionActivity([tool("run_command", { command: "npm test\nmore" })], [], on)).toEqual({ text: "Running npm test", tone: "working" });
    expect(sessionActivity([tool("edit_file", { path: "lib/posts.ts" })], [], on).text).toBe("Editing lib/posts.ts");
    expect(sessionActivity([tool("task", { description: "find the router" }, "running", [tool("grep", { pattern: "route" })])], [], on).text).toBe(
      "Subagent: Searching for route",
    );
  });
  it("shows a file being written, a reply, or the current step", () => {
    const writing: AgentItem = { kind: "assistant", id: "a", text: "", calls: [], at: 0, streaming: true, drafting: { name: "write_file", path: "app.ts", chars: 10 } };
    expect(sessionActivity([writing], [], on).text).toBe("Writing app.ts");
    const thinking: AgentItem = { kind: "assistant", id: "a", text: "", calls: [], at: 0, streaming: true };
    expect(sessionActivity([thinking], [{ content: "Build pages", status: "in_progress" }], on).text).toBe("Build pages");
    expect(sessionActivity([thinking], [], on).text).toBe("Thinking");
  });
  it("says when it waits for you, stopped or finished", () => {
    expect(sessionActivity([tool("run_command", { command: "rm x" })], [], { running: true, waiting: true }).tone).toBe("waiting");
    expect(sessionActivity([], [], off).text).toBe("Not started");
    expect(sessionActivity([{ kind: "plan", id: "p", plan: "x", status: "proposed" }], [], off).text).toBe("Plan ready for review");
    expect(sessionActivity([{ kind: "error", id: "e", text: "model unreachable" }], [], off).tone).toBe("error");
    expect(sessionActivity([tool("read_file", { path: "a" }, "done")], [{ content: "a", status: "completed" }, { content: "b", status: "pending" }], off).text).toBe(
      "Paused, 1 of 2 steps left",
    );
    expect(sessionActivity([tool("read_file", { path: "a" }, "done")], [], off).text).toBe("Done");
  });
  it("names MCP tools by their server", () => expect(toolActivity("mcp__github__list_issues", {})).toBe("Using github"));
});
