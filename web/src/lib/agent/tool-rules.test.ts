import { describe, expect, it } from "vitest";

import { MODES, TOOL_DEFS, needsApproval, toolKind, toolsFor, type McpToolInfo, type Mode } from "./tools";

// The tools' permission rules as one table over every tool and every mode (docs/product/code.md#permissions):
// a new tool or a change to needsApproval or toolsFor has to keep each of them.

const mcp: McpToolInfo[] = [
  { name: "mcp__db__query", server: "db", tool: "query", description: "Run a query", inputSchema: {}, readOnly: true },
  { name: "mcp__db__drop", server: "db", tool: "drop", description: "Drop a table", inputSchema: {}, readOnly: false },
];

// Every optional tool on, so the table sees every tool a session can be offered.
const everything = {
  computer: true,
  screen: true,
  skills: true,
  references: true,
  web: true,
  subagents: true,
  codeMode: true,
  browser: true,
  userBrowser: true,
  team: "full",
  session: "worktrees",
  media: ["image", "video"],
  mcp,
} as const satisfies Parameters<typeof toolsFor>[1];

const offered = (mode: Mode) => toolsFor(mode, everything).map((t) => t.function.name);
const modes = MODES.map((m) => m.id);

// Asked in every mode, even in full auto and even when an allow rule covers the call: commits, merges into the lead's
// folder, subagents that edit in a worktree of their own, and git commands that throw work away (git-safety.ts).
const alwaysAsked: [string, Record<string, unknown>][] = [
  ["git_commit", { message: "x" }],
  ["merge_helper", { id: "h1" }],
  ["task", { prompt: "x", edit: true }],
  ["run_command", { command: "git push --force origin main" }],
  ["run_command", { command: "git reset --hard HEAD~3" }],
  ["start_background", { command: "git rebase -i main" }],
];

describe("the tools' permission rules", () => {
  it("offers every tool in at least one mode, and knows the kind of each", () => {
    for (const t of TOOL_DEFS) {
      expect(toolKind(t.name), t.name).toBe(t.kind);
      expect(modes.some((m) => offered(m).includes(t.name)), t.name).toBe(true);
    }
  });

  it("never asks before a tool that only reads, in any mode", () => {
    for (const mode of modes)
      for (const t of TOOL_DEFS.filter((d) => d.kind === "read")) expect(needsApproval(t.name, {}, mode, {}), `${t.name} in ${mode}`).toBe(false);
  });

  it("offers nothing in plan mode that edits files or runs commands", () => {
    const acting = offered("plan").filter((n) => toolKind(n) === "edit" || toolKind(n) === "exec");
    expect(acting).toEqual([]);
    expect(offered("plan")).toContain("propose_plan");
    expect(offered("plan")).toContain("mcp__db__query");
    expect(offered("plan")).not.toContain("mcp__db__drop");
  });

  it("offers propose_plan only in plan mode", () => {
    for (const mode of modes.filter((m) => m !== "plan")) expect(offered(mode), mode).not.toContain("propose_plan");
  });

  it("asks before every edit and command in ask mode, unless an allow rule covers it", () => {
    const acting = TOOL_DEFS.filter((t) => t.kind === "edit" || t.kind === "exec").map((t) => t.name);
    // Listing branches only reads; a subagent that only reads needs no OK.
    const args = (name: string) => (name === "git_branch" ? { name: "feature" } : {});
    for (const name of acting) expect(needsApproval(name, args(name), "ask", {}), name).toBe(true);
    const stillAsked = new Set(["git_commit", "merge_helper", "start_helper"]);
    for (const name of acting.filter((n) => !stillAsked.has(n)))
      expect(needsApproval(name, args(name), "ask", { allowed: true }), `${name} with an allow rule`).toBe(false);
  });

  it("in full auto asks only before the calls that are always the user's", () => {
    const asked = TOOL_DEFS.filter((t) => needsApproval(t.name, {}, "full-auto", {})).map((t) => t.name);
    expect(asked.sort()).toEqual(["git_commit", "merge_helper", "request_secret"]);
    expect(needsApproval("run_command", { command: "npm test" }, "full-auto", {})).toBe(false);
    expect(needsApproval("delete_file", { path: "a.txt" }, "full-auto", {})).toBe(false);
  });

  it("asks before the calls that are always the user's in every mode, whatever the rules say", () => {
    for (const mode of modes)
      for (const [name, args] of alwaysAsked) {
        expect(needsApproval(name, args, mode, {}), `${name} ${JSON.stringify(args)} in ${mode}`).toBe(true);
        expect(needsApproval(name, args, mode, { allowed: true }), `${name} with an allow rule in ${mode}`).toBe(true);
      }
  });

  it("asks before deleting a file in every mode but full auto", () => {
    for (const mode of modes) expect(needsApproval("delete_file", { path: "a" }, mode, {}), mode).toBe(mode !== "full-auto");
  });

  it("asks before an MCP tool that writes unless the mode is full auto or a rule allows it, never before one that reads", () => {
    for (const mode of modes) {
      expect(needsApproval("mcp__db__query", {}, mode, { mcp }), `read-only in ${mode}`).toBe(false);
      expect(needsApproval("mcp__db__drop", {}, mode, { mcp }), `writing in ${mode}`).toBe(mode !== "full-auto");
      expect(needsApproval("mcp__db__drop", {}, mode, { mcp, allowed: true }), `writing, allowed, in ${mode}`).toBe(false);
    }
    // A tool the server didn't describe is treated as one that writes.
    expect(needsApproval("mcp__db__unknown", {}, "auto-edit", { mcp })).toBe(true);
  });

  it("leaves computer access and the user's browser to their own questions", () => {
    const outside = offered("ask").filter((n) => !toolKind(n) && !n.startsWith("mcp__"));
    expect(outside.length).toBeGreaterThan(0);
    for (const mode of modes) for (const name of outside) expect(needsApproval(name, {}, mode, {}), `${name} in ${mode}`).toBe(false);
  });
});
