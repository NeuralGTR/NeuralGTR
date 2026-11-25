import { describe, expect, it } from "vitest";

import { needsApproval, toolsFor } from "@/lib/agent/tools";
import { agentSystemPrompt } from "@/lib/agent/prompt";
import { chatTools } from "@/lib/chat/api-client";
import { pushable } from "@/lib/sharing/client";
import type { ChatMessage } from "@/types/chat";

import { COMPUTER_TOOL_NAMES, describeComputerCall, isComputerTool, parseArgs } from "./computer";

const names = (tools: { function: { name: string } }[]) => tools.map((t) => t.function.name);

describe("computer access", () => {
  it("is offered to a Code session only when it is on", () => {
    expect(names(toolsFor("ask"))).not.toContain("run_terminal");
    expect(names(toolsFor("ask", { computer: true }))).toEqual(expect.arrayContaining([...COMPUTER_TOOL_NAMES]));
    // Plan mode only reads.
    const plan = names(toolsFor("plan", { computer: true }));
    expect(plan).toContain("read_computer_file");
    expect(plan).not.toContain("run_terminal");
    expect(plan).not.toContain("write_computer_file");
  });

  it("leaves the question to the desktop app's dialog, in every mode", () => {
    for (const mode of ["ask", "auto-edit", "full-auto"] as const)
      expect(needsApproval("run_terminal", { command: "rm -rf ~/x" }, mode, { sandbox: true, rules: ["rm"] })).toBe(false);
  });

  it("tells the agent when it can reach outside the project", () => {
    const base = { projectName: "p", root: "/r", platform: "darwin", sandbox: true, network: false, mode: "ask" as const, instructions: null };
    expect(agentSystemPrompt({ ...base, computer: true })).toContain("run_terminal");
    expect(agentSystemPrompt(base)).not.toContain("run_terminal");
  });

  it("adds the tools to a chat request when on", () => {
    const off = { webSearch: false, autoSearch: false, research: false };
    expect(names(chatTools({ codeTool: true, computerAccess: false, ...off }) as never)).toEqual(["run_python"]);
    expect(names(chatTools({ codeTool: false, computerAccess: true, ...off }) as never)).toEqual([...COMPUTER_TOOL_NAMES]);
    expect(names(chatTools({ codeTool: false, computerAccess: false, ...off, autoSearch: true, memoryTools: true }) as never)).toEqual([
      "web_search",
      "fetch_url",
      "remember",
      "forget",
      "recall",
    ]);
    // Deep research searches on its own.
    expect(names(chatTools({ codeTool: false, computerAccess: false, ...off, autoSearch: true, research: true }) as never)).toEqual([]);
  });

  it("describes calls and reads their arguments", () => {
    expect(isComputerTool("run_terminal")).toBe(true);
    expect(isComputerTool("run_command")).toBe(false);
    expect(describeComputerCall("run_terminal", { command: "brew install jq" })).toBe("Ran in Terminal: brew install jq");
    expect(describeComputerCall("read_computer_file", { path: "~/a.txt" }, true)).toBe("Reading ~/a.txt");
    expect(parseArgs('{"path":"~/a"}')).toEqual({ path: "~/a" });
    expect(parseArgs("not json")).toEqual({});
    expect(parseArgs("[1]")).toEqual({});
  });

  it("never shares command output or file contents", () => {
    const run: ChatMessage = { id: "r", role: "user", content: "", codeRun: { code: "Read ~/secret.txt", output: "the text", ok: true, toolCallId: "c", tool: "read_computer_file" } };
    expect(pushable(run).codeRun?.output).not.toContain("the text");
    expect(pushable(run).codeRun?.code).toBe("Read ~/secret.txt");
    const shot: ChatMessage = { id: "s", role: "user", content: "", codeRun: { code: "Took a screenshot", output: "ok", ok: true, tool: "take_screenshot", image: "data:x" } };
    expect(pushable(shot).codeRun?.image).toBeUndefined();
    const web: ChatMessage = { id: "w", role: "user", content: "", codeRun: { code: "Searched", output: "[1] a", ok: true, tool: "web_search" } };
    expect(pushable(web).codeRun?.output).toBe("[1] a");
    const py: ChatMessage = { id: "p", role: "user", content: "", codeRun: { code: "print(1)", output: "1", ok: true } };
    expect(pushable(py).codeRun?.output).toBe("1");
  });
});
