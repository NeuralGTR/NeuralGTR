import { describe, expect, it } from "vitest";

import { RUN_PYTHON_TOOL } from "@/lib/chat/code-tool";
import { toolsFor } from "@/lib/agent/tools";

import { repairToolCall, type ToolSchema } from "./repair";
import { WEB_TOOLS } from "./web-tools";

const code = toolsFor("full-auto", { computer: true }) as ToolSchema[];
const chat = [RUN_PYTHON_TOOL, ...WEB_TOOLS] as unknown as ToolSchema[];

describe("tool-call repair", () => {
  // [tools, name, arguments, repaired name, repaired args]
  const fixed: [ToolSchema[], string, string, string, Record<string, unknown>][] = [
    [code, "run_command", '{"command":"ls","timeout_ms":"20"}', "run_command", { command: "ls", timeout_ms: 20 }],
    [code, "bash", '{"command":"ls"}', "run_command", { command: "ls" }],
    [code, "functions.read_file", '{"path":"a"}', "read_file", { path: "a" }],
    [code, "Read-File", '{"path":"a"}', "read_file", { path: "a" }],
    [code, "read_file", JSON.stringify(JSON.stringify({ path: "a" })), "read_file", { path: "a" }],
    [code, "read_file", '```json\n{"path":"a"}\n```', "read_file", { path: "a" }],
    [code, "read_file", '{"path":"a","offset":null}', "read_file", { path: "a" }],
    [chat, "web_search", '{"query":"x","lang":"en"}', "web_search", { query: "x" }],
    [chat, "web_search", '"cats"', "web_search", { query: "cats" }],
    [chat, "python", '{"code":"print(1)"}', "run_python", { code: "print(1)" }],
  ];
  it.each(fixed)("%#: %s(%s)", (tools, name, args, toName, toArgs) => {
    const r = repairToolCall({ name, arguments: args }, tools);
    expect(r).toMatchObject({ ok: true, name: toName, args: toArgs });
  });

  it("leaves valid calls as they are, byte for byte", () => {
    const r = repairToolCall({ name: "read_file", arguments: '{"path": "a"}' }, code);
    expect(r).toMatchObject({ ok: true, json: '{"path": "a"}', fixes: [] });
  });

  it("refuses what it can't fix without guessing", () => {
    expect(repairToolCall({ name: "read_file", arguments: "{not json" }, code)).toMatchObject({ ok: false, error: expect.stringMatching(/JSON/) });
    expect(repairToolCall({ name: "teleport", arguments: "{}" }, code)).toMatchObject({ ok: false, error: expect.stringMatching(/isn't available/) });
    // "search" could mean the web or the project: not mapped.
    expect(repairToolCall({ name: "search", arguments: '{"query":"x"}' }, code).ok).toBe(false);
    // A bare value only fills a tool with exactly one required field.
    expect(repairToolCall({ name: "read_file", arguments: "5" }, code).ok).toBe(true);
    expect(repairToolCall({ name: "edit_file", arguments: '"x"' }, code).ok).toBe(false);
    // Text that isn't a number stays text, for the tool's own error.
    expect(repairToolCall({ name: "run_command", arguments: '{"command":"ls","timeout_ms":"soon"}' }, code)).toMatchObject({ ok: true, args: { timeout_ms: "soon" } });
  });

  it("maps a shell name to the computer's terminal in a chat without Code's run_command", () => {
    const computerOnly = toolsFor("full-auto", { computer: true }).filter((t) => t.function.name !== "run_command") as ToolSchema[];
    expect(repairToolCall({ name: "bash", arguments: '{"command":"ls"}' }, computerOnly).name).toBe("run_terminal");
  });
});
