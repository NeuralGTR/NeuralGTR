import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { localCalls, localProject } from "./local-calls";

let root: string;
let state: string;
let call: ReturnType<typeof localCalls>;
let id: string;

beforeEach(() => {
  const base = mkdtempSync(path.join(os.tmpdir(), "ngtr-"));
  root = path.join(base, "proj");
  state = path.join(base, "state");
  mkdirSync(root);
  writeFileSync(path.join(root, "AGENTS.md"), "Use tabs.\n");
  writeFileSync(path.join(root, "a.txt"), "one\n");
  const p = localProject(root, path.join(base, "home"));
  id = p.id;
  call = localCalls(p, state);
});

describe("ngtr's calls", () => {
  it.each([
    // [what, channel, arg, error]
    ["another project", "code:tool", () => ({ project: "local:/elsewhere", name: "read_file", args: { path: "a.txt" } }), "Not allowed."],
    ["no project", "code:instructions", () => ({}), "Not allowed."],
    ["a channel the host may not use", "code:add-project", () => ({ project: id }), "Not allowed."],
    ["an inherited name", "toString", () => ({ project: id }), "Not allowed."],
    ["computer access", "computer:tool", () => ({ project: id, name: "computer_read_file", args: { path: "/etc/hosts" } }), "no computer access"],
    ["MCP", "code:mcp-call", () => ({ project: id, name: "mcp__x__y", args: {} }), "only in the NeuralGTR app"],
    ["an unknown tool", "code:tool", () => ({ project: id, name: "rm_rf", args: {} }), "Unknown tool"],
    ["a path outside the project", "code:tool", () => ({ project: id, name: "read_file", args: { path: "../state/x" } }), ""],
  ])("refuses %s", async (_what, channel, arg, error) => {
    const r = call(channel, arg());
    await expect(r).rejects.toThrow(error);
  });

  it("runs the project's tools, instructions and checkpoints", async () => {
    const read = (await call("code:tool", { project: id, name: "read_file", args: { path: "a.txt" }, hooks: false })) as { output: string };
    expect(read.output).toContain("one");
    expect(await call("code:instructions", { project: id })).toContain("Use tabs.");
    const snap = String(await call("code:checkpoint", { project: id, label: "before" }));
    await call("code:tool", { project: id, name: "write_file", args: { path: "a.txt", content: "two\n" }, hooks: false, format: false });
    expect(readFileSync(path.join(root, "a.txt"), "utf8")).toBe("two\n");
    await call("code:restore", { project: id, id: snap });
    expect(readFileSync(path.join(root, "a.txt"), "utf8")).toBe("one\n");
    expect(await call("code:mcp-tools", { project: id })).toEqual({ servers: [] });
  });

  it("only starts in a project folder", () => {
    expect(() => localProject(os.homedir(), os.homedir())).toThrow("project folder");
    expect(() => localProject("/", os.homedir())).toThrow("project folder");
  });
});
