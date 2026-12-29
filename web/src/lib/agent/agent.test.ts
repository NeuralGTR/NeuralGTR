import { describe, expect, it } from "vitest";

import { agentBrowserHow, type BrowserHas } from "@/lib/browser/agent-browser";
import { StreamCut, type StreamHandlers } from "@/lib/chat/api-client";
import type { Usage } from "@/lib/chat/sse";

import { diffLines, diffStats, hunks, splitUnifiedDiff } from "./diff";
import { CONTINUE_NOTE, FILE_NUDGE, MAX_STEP_RETRIES, backgroundNote, runAgent, sameFailures, toMessages, wantsFileNudge, type AgentItem, type Todo } from "./loop";
import { BUILT_IN_AGENTS, type AgentDef } from "./agents";
import { fitMessages, MAX_OVERFLOWS } from "@/lib/chat/fit";
import { subagentTree } from "./subagent-tree";
import { agentSystemPrompt, fitInstructions, subagentSystemPrompt } from "./prompt";
import { sessionStats } from "./stats";
import { agentReady, cleanRule, commandRule, describeCall, editingSubagentTools, needsApproval, ruleMatches, subagentTools, toolsFor, type McpToolInfo } from "./tools";

describe("permissions", () => {
  const sb = {};
  it("never asks for reads, asks for edits only in ask mode", () => {
    expect(needsApproval("read_file", {}, "ask", sb)).toBe(false);
    expect(needsApproval("edit_file", {}, "ask", sb)).toBe(true);
    expect(needsApproval("edit_file", {}, "auto-edit", sb)).toBe(false);
  });
  it("asks for commands only in ask mode, unless an allow rule decides the call", () => {
    expect(needsApproval("run_command", { command: "npm test" }, "ask", sb)).toBe(true);
    expect(needsApproval("run_command", { command: "npm test" }, "auto-edit", sb)).toBe(false);
    expect(needsApproval("run_command", { command: "npm test" }, "full-auto", sb)).toBe(false);
    expect(needsApproval("run_command", { command: "npm test -- -u" }, "ask", { allowed: true })).toBe(false);
    // Commits are asked every time, whatever the rules say.
    expect(needsApproval("git_commit", { message: "x" }, "ask", { allowed: true })).toBe(true);
  });
  it("remembers safe command prefixes only", () => {
    expect(commandRule("npm test -- --watch=false")).toBe("npm test");
    expect(commandRule("pytest -q")).toBe("pytest");
    expect(commandRule("npm test && rm -rf /")).toBeNull();
  });
  it.each([
    ["npm test", "npm test", true],
    ["npm test", "npm test -- -u", true],
    ["npm test", "npm testing", false],
    ["git status *", "git status", true],
    ["git status *", "git status -s", true],
    ["git status *", "git stash", false],
    ["npm run *:check", "npm run types:check", true],
    ["npm run *:check", "npm run build", false],
    ["pytest tests/*", "pytest tests/unit -q", true],
    ["a.b", "axb", false],
  ] as const)("rule %j matches %j: %s", (rule, command, want) => {
    expect(ruleMatches(rule, command)).toBe(want);
  });
  it.each([
    ["  git   status  * ", "git status *"],
    ["*", null],
    [" * ", null],
    ["rm -rf / && echo", null],
    ["", null],
  ] as const)("cleans a typed rule %j", (text, want) => {
    expect(cleanRule(text)).toBe(want);
  });
  it("marks today's GTR models as not trained for the agent's tools", () => {
    expect(agentReady({ id: "gtr-1-9b-ft-chat" })).toBe(false);
    expect(agentReady({ id: "qwen3.5-35b-a3b" })).toBe(true);
    expect(agentReady({ id: "gtr-x", provider: { kind: "openai" } })).toBe(true);
  });
  it("offers read tools and propose_plan only in plan mode", () => {
    const plan = toolsFor("plan").map((t) => t.function.name);
    expect(plan).toContain("propose_plan");
    expect(plan).not.toContain("edit_file");
    expect(plan).not.toContain("run_command");
    expect(toolsFor("ask").map((t) => t.function.name)).not.toContain("propose_plan");
  });
  it("offers subagents in every mode, and gives subagents only the reading tools", () => {
    for (const m of ["ask", "plan", "full-auto"] as const) expect(toolsFor(m).map((t) => t.function.name)).toContain("task");
    const sub = subagentTools().map((t) => t.function.name);
    expect(sub).toEqual(expect.arrayContaining(["read_file", "grep", "glob", "list_dir"]));
    for (const n of ["edit_file", "write_file", "run_command", "task", "update_todos", "propose_plan", "show_artifact"]) expect(sub).not.toContain(n);
    expect(editingSubagentTools().map((t) => t.function.name)).not.toContain("show_artifact");
    // Showing the user a page only reads: every mode of the session itself has it, without asking.
    for (const m of ["ask", "plan", "full-auto"] as const) expect(toolsFor(m).map((t) => t.function.name)).toContain("show_artifact");
    expect(needsApproval("show_artifact", { path: "a.html" }, "ask", {})).toBe(false);
  });
  it("offers picture and video generation only for the kinds the user's providers make, never in plan mode or to subagents", () => {
    const names = (m: "ask" | "plan" | "full-auto", media?: ("image" | "video")[]) => toolsFor(m, { media }).map((t) => t.function.name);
    expect(names("ask")).not.toContain("generate_image");
    expect(names("ask", ["image"])).toContain("generate_image");
    expect(names("ask", ["image"])).not.toContain("generate_video");
    expect(names("full-auto", ["image", "video"])).toEqual(expect.arrayContaining(["generate_image", "generate_video"]));
    // It writes a file and costs money: plan mode only reads, and it is asked about in ask mode.
    expect(names("plan", ["image", "video"])).not.toContain("generate_image");
    expect(needsApproval("generate_image", { prompt: "a fox" }, "ask", {})).toBe(true);
    for (const n of ["generate_image", "generate_video"]) {
      expect(subagentTools().map((t) => t.function.name)).not.toContain(n);
      expect(editingSubagentTools().map((t) => t.function.name)).not.toContain(n);
    }
  });
});

describe("more tools", () => {
  const sb = {};
  it("always asks before a commit, and before a delete unless full auto", () => {
    for (const m of ["ask", "auto-edit", "full-auto"] as const) expect(needsApproval("git_commit", { message: "x" }, m, sb)).toBe(true);
    expect(needsApproval("delete_file", { path: "a" }, "auto-edit", sb)).toBe(true);
    expect(needsApproval("delete_file", { path: "a" }, "full-auto", sb)).toBe(false);
    expect(needsApproval("multi_edit", { path: "a", edits: [] }, "auto-edit", sb)).toBe(false);
    expect(needsApproval("git_branch", {}, "ask", sb)).toBe(false);
    expect(needsApproval("git_branch", { name: "x" }, "ask", sb)).toBe(true);
    expect(needsApproval("web_search", { query: "x" }, "ask", sb)).toBe(false);
  });
  it("offers web tools and ask_user in plan mode, but nothing that writes or starts things", () => {
    const plan = toolsFor("plan").map((t) => t.function.name);
    expect(plan).toEqual(expect.arrayContaining(["web_search", "fetch_url", "ask_user", "git_log"]));
    for (const n of ["multi_edit", "delete_file", "move_file", "git_commit", "git_branch", "start_background", "stop_background"]) expect(plan).not.toContain(n);
    const planComputer = toolsFor("plan", { computer: true }).map((t) => t.function.name);
    expect(planComputer).toContain("take_screenshot");
    for (const n of ["run_terminal", "open_url", "write_clipboard", "notify"]) expect(planComputer).not.toContain(n);
  });
  it("lets subagents search the web but not stop background commands", () => {
    const sub = subagentTools().map((t) => t.function.name);
    expect(sub).toEqual(expect.arrayContaining(["web_search", "fetch_url", "git_log"]));
    for (const n of ["ask_user", "stop_background", "read_background", "multi_edit"]) expect(sub).not.toContain(n);
  });
});

describe("prompt", () => {
  const base = {
    projectName: "p",
    root: "/p",
    platform: "darwin",
    sandbox: true,
    network: false,
    mode: "ask" as const,
  };
  it("includes AGENTS.md and says to read it first", () => {
    const p = agentSystemPrompt({ ...base, instructions: "Use tabs." });
    expect(p).toContain("Use tabs.");
    expect(p).toMatch(/AGENTS\.md.*before doing anything else/);
  });
  it("lists the project's own checks for the agent and an editing subagent, and points the check step at them", () => {
    const checks = "- `pnpm test` (vitest run)";
    const p = agentSystemPrompt({ ...base, instructions: null, checks });
    expect(p).toContain(`<project_checks>\n${checks}\n</project_checks>`);
    expect(p).toMatch(/Check your work: .*under Project checks below/);
    expect(agentSystemPrompt({ ...base, instructions: null })).not.toContain("project_checks");
    expect(subagentSystemPrompt({ ...base, instructions: null, checks, edit: true })).toContain(checks);
    // A research subagent runs nothing.
    expect(subagentSystemPrompt({ ...base, instructions: null, checks })).not.toContain(checks);
  });
  it("says subfolder AGENTS.md files come with tool results, also when the root has none", () => {
    expect(agentSystemPrompt({ ...base, instructions: "x" })).toMatch(/subfolder that has its own AGENTS\.md, it is added/);
    expect(agentSystemPrompt({ ...base, instructions: null })).toMatch(/root has no AGENTS\.md.*added to that tool's result/);
  });
  it("sends every command to run_command when there is no sandbox, keeping run_terminal for outside the project", () => {
    const off = agentSystemPrompt({ ...base, sandbox: false, computer: true, instructions: null });
    expect(off).toMatch(/as the user, without a sandbox: they have network access/);
    expect(off).toMatch(/needs a file or folder outside the project, use run_terminal/);
    expect(agentSystemPrompt({ ...base, computer: true, instructions: null })).toMatch(/outside the project or the sandbox \(installing/);
  });
  it("makes no identity claims", () => {
    expect(agentSystemPrompt({ ...base, instructions: null })).not.toMatch(/you are (gtr|neuralgtr)\b/i);
  });
  it("gives subagents a read-only prompt with AGENTS.md", () => {
    const p = subagentSystemPrompt({ projectName: "p", root: "/p", platform: "darwin", instructions: "Use tabs." });
    expect(p).toContain("Use tabs.");
    expect(p).toMatch(/can only read/);
    expect(p).not.toMatch(/you are (gtr|neuralgtr)\b/i);
  });
});

describe("diff", () => {
  it("finds added and removed lines with context hunks", () => {
    const lines = diffLines("a\nb\nc\nd", "a\nB\nc\nd\ne");
    expect(diffStats(lines)).toEqual({ added: 2, removed: 1 });
    const h = hunks(lines, 1);
    expect(h).toHaveLength(1);
    expect(h[0].lines.map((l) => l.type)).toEqual(["same", "del", "add", "same", "same", "add"]);
  });
  it("treats a new file as all added", () => {
    expect(diffStats(diffLines("", "x\ny"))).toEqual({ added: 2, removed: 0 });
  });
  it("splits git diffs by file", () => {
    const d = "diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/y b/y\n+++ b/y\n@@ -0,0 +1 @@\n+z\n";
    expect(splitUnifiedDiff(d).map((f) => [f.path, f.added, f.removed])).toEqual([
      ["x.ts", 1, 1],
      ["y", 1, 0],
    ]);
  });
  it("tells a removed `-- x` from a header, and reads the paths git quotes", () => {
    const d = [
      "diff --git a/q.sql b/q.sql\n--- a/q.sql\n+++ b/q.sql\n@@ -1,2 +1,2 @@\n--- a comment\n-x\n+++ b\n+y\n",
      String.raw`diff --git "a/caf\303\251 \\303.txt" "b/caf\303\251 \\303.txt"` + "\n" + String.raw`+++ "b/caf\303\251 \\303.txt"` + "\n@@ -1 +1 @@\n-a\n+b\n",
      "diff --git a/my b/pic.png b/my b/pic.png\nBinary files differ\n",
      "diff --git a/gone b/gone\ndeleted file mode 100644\n--- a/gone\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n",
    ].join("");
    expect(splitUnifiedDiff(d).map((f) => [f.path, f.added, f.removed])).toEqual([
      ["q.sql", 2, 2],
      ["café \\303.txt", 1, 1],
      ["my b/pic.png", 0, 0],
      ["gone", 0, 1],
    ]);
  });
});

describe("messages", () => {
  it("gives every tool call a result, also ones that never ran", () => {
    const items: AgentItem[] = [
      { kind: "user", id: "1", text: "hi", at: 0 },
      {
        kind: "assistant",
        id: "2",
        text: "",
        calls: [
          { id: "c1", name: "read_file", arguments: '{"path":"a"}' },
          { id: "c2", name: "list_dir", arguments: "{}" },
        ],
        at: 0,
      },
      {
        kind: "tool",
        id: "3",
        callId: "c1",
        name: "read_file",
        args: {},
        status: "done",
        output: "content",
      },
    ];
    const m = toMessages(items, "sys");
    expect(m.map((x) => x.role)).toEqual(["system", "user", "assistant", "tool", "tool"]);
    expect(m[3].content).toBe("content");
    expect(m[4].content).toMatch(/stopped/);
  });
  it("shortens old tool outputs first to fit", () => {
    const big = "x".repeat(5000);
    const msgs = [
      { role: "system", content: "s" },
      { role: "user", content: "u1" },
      { role: "tool", content: big, tool_call_id: "a" },
      { role: "user", content: "u2" },
      { role: "tool", content: big, tool_call_id: "b" },
    ];
    const out = fitMessages(msgs, 6000);
    expect(out[2].content!.length).toBeLessThan(500);
    expect(out[4].content).toBe(big);
  });
  it("shortens this turn's earlier steps too, cutting the same ones for several steps so a server's cache still matches", () => {
    const turn = (steps: number) => [
      { role: "system", content: "s" },
      { role: "user", content: "u" },
      ...Array.from({ length: steps }, (_, i) => [
        { role: "assistant", content: null, tool_calls: [{ id: `${i}`, type: "function" as const, function: { name: "read_file", arguments: "{}" } }] },
        { role: "tool", content: "x".repeat(1000), tool_call_id: `${i}` },
      ]).flat(),
    ];
    const cut = (steps: number) => fitMessages(turn(steps), 20_000).filter((m) => m.role === "tool" && m.content!.length < 1000).length;
    expect(cut(15)).toBe(0);
    const cuts = [20, 21, 22, 23, 24, 25].map(cut);
    expect(cuts[0]).toBeGreaterThan(0);
    expect(new Set(cuts).size).toBeLessThanOrEqual(3);
    // The newest results stay whole, and a written file is cut inside valid JSON.
    expect(fitMessages(turn(24), 20_000).at(-1)!.content).toHaveLength(1000);
    const wrote = fitMessages(
      [{ role: "user", content: "u" }, { role: "user", content: "u" }, { role: "assistant", content: null, tool_calls: [{ id: "w", type: "function", function: { name: "write_file", arguments: JSON.stringify({ path: "a.ts", content: "c".repeat(9000) }) } }] }, { role: "tool", content: "ok", tool_call_id: "w" }, { role: "assistant", content: "next" }],
      4000,
    )[2].tool_calls![0].function.arguments;
    expect(JSON.parse(wrote)).toMatchObject({ path: "a.ts" });
    expect(wrote.length).toBeLessThan(600);
  });
  it("cuts the middle of one result too long for the whole window", () => {
    const out = fitMessages([{ role: "system", content: "s" }, { role: "user", content: "u" }, { role: "assistant", content: "a" }, { role: "tool", content: `START${"x".repeat(50_000)}END`, tool_call_id: "a" }], 8000);
    expect(out[3].content!.length).toBeLessThan(8200);
    expect(out[3].content).toMatch(/^START[\s\S]*left out[\s\S]*END$/);
  });
});

describe("the project's instructions on a small window", () => {
  it("are whole when they fit in a quarter of it, else their start and where to read on", () => {
    const text = Array.from({ length: 2000 }, (_, i) => `rule ${i}`).join("\n");
    expect(fitInstructions(text, 200_000)).toBe(text);
    const cut = fitInstructions(text, 8000);
    expect(cut.length).toBeLessThan(6500);
    expect(cut).toMatch(/^rule 0\n[\s\S]*AGENTS\.md goes on/);
  });
});

/** A fake model that answers with the next scripted step. */
function fakeModel(steps: { text?: string; calls?: { name: string; args: unknown }[]; usage?: Usage }[]) {
  let i = 0;
  const seen: Record<string, unknown>[] = [];
  const complete = async (body: Record<string, unknown>, h: StreamHandlers) => {
    seen.push(body);
    const s = steps[i++] ?? { text: "done" };
    if (s.text) h.onDelta(s.text);
    h.onFinish(
      "stop",
      s.usage ?? null,
      (s.calls ?? []).map((c, k) => ({
        id: `call${i}_${k}`,
        name: c.name,
        arguments: JSON.stringify(c.args),
      })),
    );
  };
  return { complete, seen };
}

describe("agent loop", () => {
  const base = (over: Partial<Parameters<typeof runAgent>[0]> = {}) => {
    const todos: Todo[][] = [];
    return {
      todos,
      opts: {
        items: [{ kind: "user", id: "u", text: "fix it", at: 0 }] as AgentItem[],
        system: "sys",
        model: "m",
        mode: () => "ask" as const,
        contextTokens: 32_000,
        needsApproval: () => false,
        approve: async () => "once" as const,
        exec: async (name: string) => ({ output: `ran ${name}` }),
        onTodos: (t: Todo[]) => todos.push(t),
        update: () => undefined,
        signal: new AbortController().signal,
        complete: fakeModel([]).complete,
        ...over,
      },
    };
  };

  it("runs tools until the model answers without one", async () => {
    const model = fakeModel([{ calls: [{ name: "read_file", args: { path: "a" } }] }, { text: "Fixed." }]);
    const { opts } = base({ complete: model.complete });
    const r = await runAgent(opts);
    expect(r.end).toBe("done");
    const tool = r.items.find((x) => x.kind === "tool");
    expect(tool && tool.kind === "tool" && tool.output).toBe("ran read_file");
    // The second call carries the tool result.
    expect(JSON.stringify(model.seen[1].messages)).toContain("ran read_file");
    // No DRY repeat penalty: it bent exact copies (old_string) away from the file's text.
    expect(model.seen.every((b) => b.dry_multiplier === 0)).toBe(true);
  });

  it("keeps the provider's token count on each step's reply, and the session's stats add them up", async () => {
    const model = fakeModel([
      { calls: [{ name: "read_file", args: { path: "a" } }], usage: { prompt_tokens: 1200, completion_tokens: 40, total_tokens: 1240 } },
      { text: "Fixed.", usage: { prompt_tokens: 1300, completion_tokens: 10, total_tokens: 1310, prompt_tokens_details: { cached_tokens: 1100 } } },
    ]);
    const r = await runAgent(base({ complete: model.complete }).opts);
    const replies = r.items.filter((x) => x.kind === "assistant");
    expect(replies.map((x) => x.kind === "assistant" && x.usage)).toEqual([{ input: 1200, output: 40 }, { input: 1300, output: 10, cached: 1100 }]);
    expect(sessionStats(r.items).usage).toEqual({ input: 2500, output: 50, cached: 1100 });
  });

  it("says so when a call fails the same way again, and stops running it after that", async () => {
    const curl = { name: "run_command", args: { command: "curl -s https://registry.npmjs.org/react" } };
    const model = fakeModel([{ calls: [curl] }, { calls: [curl] }, { calls: [curl] }, { calls: [{ name: "run_command", args: { command: "ls" } }] }, { text: "No network." }]);
    let runs = 0;
    const { opts } = base({
      complete: model.complete,
      exec: async (_n: string, a: Record<string, unknown>) => (runs++, a.command === "ls" ? { output: "a", exitCode: 0 } : { output: "exit=6\n[exit code 1]", exitCode: 1 }),
    });
    const r = await runAgent(opts);
    const tools = r.items.filter((x) => x.kind === "tool") as Extract<AgentItem, { kind: "tool" }>[];
    expect(runs).toBe(3);
    expect(tools[0].output).not.toContain("exact call");
    expect(tools[1].output).toContain("You ran this exact call before");
    expect(tools[2]).toMatchObject({ status: "error" });
    expect(tools[2].output).toContain("already failed 2 times");
    expect(r.end).toBe("done");
  });

  it("lets the user's next message start the count again, and never counts successes", () => {
    const t = (exitCode: number): AgentItem => ({ kind: "tool", id: "t", callId: "c", name: "run_command", args: { command: "x" }, status: "done", output: "o", exitCode });
    expect(sameFailures([t(1), t(1)], "run_command", { command: "x" })).toHaveLength(2);
    expect(sameFailures([t(1), { kind: "user", id: "u", text: "try again", at: 0 }, t(1)], "run_command", { command: "x" })).toHaveLength(1);
    expect(sameFailures([t(0), t(0)], "run_command", { command: "x" })).toHaveLength(0);
    expect(sameFailures([t(1)], "run_command", { command: "y" })).toHaveLength(0);
  });

  it("ends the turn at ask_user and sends a screenshot back as an image", async () => {
    const model = fakeModel([{ calls: [{ name: "take_screenshot", args: {} }] }, { calls: [{ name: "ask_user", args: { question: "Which?", choices: ["A", "B"] } }] }]);
    const { opts } = base({ complete: model.complete, computer: () => true, exec: async () => ({ output: "Took a screenshot.", image: "data:image/jpeg;base64,AAA" }) });
    const r = await runAgent(opts);
    expect(r.end).toBe("done");
    expect(r.items.at(-1)).toMatchObject({ kind: "tool", name: "ask_user", status: "done" });
    expect(JSON.stringify(model.seen[1].messages)).toContain("data:image/jpeg;base64,AAA");
    expect(model.seen.length).toBe(2);
  });

  it("sends a model that can't read images a note instead of the screenshot its server would reject", async () => {
    const model = fakeModel([{ calls: [{ name: "take_screenshot", args: {} }] }, { text: "I can't see it." }]);
    const { opts } = base({ complete: model.complete, vision: false, computer: () => true, exec: async () => ({ output: "Looked at the screen.", image: "data:image/jpeg;base64,AAA" }) });
    await runAgent(opts);
    const sent = JSON.stringify(model.seen[1].messages);
    expect(sent).not.toContain("data:image/jpeg;base64,AAA");
    expect(sent).toContain("pick a model that reads images");
  });

  it("says so when a message gets an empty reply, but not when the work before it was the answer", async () => {
    const nothing = await runAgent(base({ complete: fakeModel([{ text: " " }]).complete }).opts);
    expect(nothing.end).toBe("error");
    expect(nothing.items.at(-1)).toMatchObject({ kind: "error", text: expect.stringContaining("empty answer") });
    const worked = fakeModel([{ calls: [{ name: "read_file", args: { path: "a" } }] }, { text: "" }]);
    expect((await runAgent(base({ complete: worked.complete }).opts)).end).toBe("done");
  });

  it("asks first and respects a denial", async () => {
    let executed = false;
    const model = fakeModel([{ calls: [{ name: "run_command", args: { command: "rm -rf x" } }] }, { text: "OK, I won't." }]);
    const { opts } = base({
      complete: model.complete,
      needsApproval: () => true,
      approve: async () => "deny",
      exec: async () => {
        executed = true;
        return { output: "" };
      },
    });
    const r = await runAgent(opts);
    expect(executed).toBe(false);
    expect(r.items.some((x) => x.kind === "tool" && x.status === "denied")).toBe(true);
    expect(JSON.stringify(model.seen[1].messages)).toContain("declined");
  });

  it("keeps the task list and stops at a proposed plan", async () => {
    const model = fakeModel([
      {
        calls: [
          {
            name: "update_todos",
            args: { todos: [{ content: "look", status: "in_progress" }] },
          },
        ],
      },
      { calls: [{ name: "propose_plan", args: { plan: "1. change a" } }] },
    ]);
    const { opts, todos } = base({
      complete: model.complete,
      mode: () => "plan",
    });
    const r = await runAgent(opts);
    expect(todos[0][0].content).toBe("look");
    expect(r.end).toBe("plan");
    expect(r.items.at(-1)).toMatchObject({
      kind: "plan",
      plan: "1. change a",
      status: "proposed",
    });
  });

  it("reports bad arguments to the model instead of failing", async () => {
    const complete = async (_b: Record<string, unknown>, h: StreamHandlers) =>
      h.onFinish("stop", null, [{ id: "x", name: "read_file", arguments: "{not json" }]);
    let n = 0;
    const { opts } = base({
      complete: async (b, h) => (n++ === 0 ? complete(b, h) : fakeModel([{ text: "ok" }]).complete(b, h)),
    });
    const r = await runAgent(opts);
    expect(r.items.some((x) => x.kind === "tool" && x.status === "error" && /JSON/.test(x.output))).toBe(true);
  });

  it("asks once to write files when the model only shows code", async () => {
    const code = "Here it is:\n```html\n" + "<p>x</p>\n".repeat(8) + "```";
    const model = fakeModel([{ text: code }, { calls: [{ name: "write_file", args: { path: "index.html", content: "x" } }] }, { text: code }]);
    const { opts } = base({ complete: model.complete });
    const r = await runAgent(opts);
    expect(r.end).toBe("done");
    expect(r.items.filter((x) => x.kind === "user" && x.auto)).toHaveLength(1);
    expect(JSON.stringify(model.seen[1].messages)).toContain("write_file or edit_file");
    expect(model.seen).toHaveLength(3);
  });

  it("doesn't nudge short snippets, plan mode, or after a file was written", () => {
    const items: AgentItem[] = [{ kind: "user", id: "u", text: "x", at: 0 }];
    expect(wantsFileNudge("Use `npm test`.\n```sh\nnpm test\n```", items)).toBe(false);
    const long = "```js\n" + "a;\n".repeat(10) + "```";
    expect(wantsFileNudge(long, items)).toBe(true);
    const wrote: AgentItem[] = [...items, { kind: "tool", id: "t", callId: "c", name: "write_file", args: {}, status: "done", output: "" }];
    expect(wantsFileNudge(long, wrote)).toBe(false);
    expect(wantsFileNudge(long, [...items, { kind: "user", id: "n", text: FILE_NUDGE, at: 0, auto: "file-nudge" }])).toBe(false);
  });

  it("stops after the step limit", async () => {
    const forever = async (_b: Record<string, unknown>, h: StreamHandlers) =>
      h.onFinish("stop", null, [{ id: String(Math.random()), name: "list_dir", arguments: "{}" }]);
    const { opts } = base({ complete: forever, maxSteps: 3 });
    expect((await runAgent(opts)).end).toBe("steps");
  });

  it("doesn't run a tool the model wasn't offered", async () => {
    let executed = false;
    const model = fakeModel([{ calls: [{ name: "edit_file", args: { path: "a", old_string: "x", new_string: "y" } }] }, { text: "ok" }]);
    const { opts } = base({
      complete: model.complete,
      mode: () => "plan",
      exec: async () => {
        executed = true;
        return { output: "" };
      },
    });
    const r = await runAgent(opts);
    expect(executed).toBe(false);
    expect(r.items.some((x) => x.kind === "tool" && x.status === "error" && /isn't available/.test(x.output))).toBe(true);
  });

  it("at the step limit, asks for one last answer with tool calls off and the same tools listed", async () => {
    const seen: Record<string, unknown>[] = [];
    const forever = async (b: Record<string, unknown>, h: StreamHandlers) => {
      seen.push(b);
      // A model that calls a tool anyway on the last reply: the call is dropped, never run or kept in the history.
      if (b.tool_choice === "none") h.onDelta("Done: a. Left: b.");
      h.onFinish("stop", null, [{ id: String(Math.random()), name: "list_dir", arguments: "{}" }]);
    };
    const { opts } = base({ complete: forever, maxSteps: 2 });
    const r = await runAgent(opts);
    expect(r.end).toBe("steps");
    expect(seen).toHaveLength(3);
    // The tool list stays as it was, so the provider's cached prompt prefix still matches.
    expect(seen[2].tools).toEqual(seen[1].tools);
    expect(seen.map((b) => b.tool_choice)).toEqual([undefined, undefined, "none"]);
    expect(JSON.stringify(seen[2].messages)).toContain("tools are off now");
    const last = r.items.filter((x) => x.kind === "assistant").at(-1);
    expect(last).toMatchObject({ text: "Done: a. Left: b.", calls: [] });
    expect(r.items.filter((x) => x.kind === "tool")).toHaveLength(2);
    // Its own kind, so the transcript says why tools are off rather than the file-nudge line.
    expect(r.items.some((x) => x.kind === "user" && x.auto === "step-limit")).toBe(true);
  });

  it("gives the model its reasoning back with the calls it led to, within the turn it belongs to", async () => {
    const seen: { messages: { role: string; reasoning_content?: string }[] }[] = [];
    let n = 0;
    const thinking = async (b: Record<string, unknown>, h: StreamHandlers) => {
      seen.push(b as never);
      h.onReasoning?.(`thought ${++n}`);
      if (n === 1) return h.onFinish("stop", null, [{ id: "a", name: "list_dir", arguments: "{}" }]);
      h.onDelta("ok");
      h.onFinish("stop", null, []);
    };
    const { opts } = base({ complete: thinking });
    const { items } = await runAgent(opts);
    const thoughts = (i: number) => seen[i].messages.filter((m) => m.role === "assistant").map((m) => m.reasoning_content);
    expect(thoughts(1)).toEqual(["thought 1"]);
    await runAgent({ ...opts, items: [...items, { kind: "user", id: "u2", text: "and now?", at: 1 }] });
    expect(thoughts(2)).toEqual([undefined, undefined]);
  });

  const shots = (n: number, chars = 3): AgentItem[] =>
    Array.from({ length: n }, (_, i): AgentItem[] => [
      { kind: "assistant", id: `a${i}`, text: "", at: 0, calls: [{ id: `c${i}`, name: "take_screenshot", arguments: "{}" }] },
      { kind: "tool", id: `t${i}`, callId: `c${i}`, name: "take_screenshot", args: {}, status: "done", output: "Took it.", image: `data:${i}:`.padEnd(chars, "x") },
    ]).flat();
  const sentShots = (messages: unknown) => [...JSON.stringify(messages).matchAll(/data:(\d+):/g)].map((m) => Number(m[1]));

  it("sends only the newest pictures, and leaves old ones out in batches so the request's start rarely changes", () => {
    const user: AgentItem = { kind: "user", id: "u", text: "look", at: 0, attachments: [{ id: "mine", name: "m.png", size: 1, kind: "image", text: "", truncated: false, dataUrl: "data:99:" }] };
    const limit = { count: 4, chars: 1000 };
    const after = (n: number) => sentShots(toMessages([user, ...shots(n)], "sys", true, limit));
    expect(after(3)).toEqual([99, 0, 1, 2]);
    // The agent's own go first, two at a time; what the user attached stays.
    expect(after(4)).toEqual([99, 2, 3]);
    expect(after(5)).toEqual([99, 2, 3, 4]);
    expect(after(6)).toEqual([99, 4, 5]);
    expect(JSON.stringify(toMessages([user, ...shots(4)], "sys", true, limit))).toContain("an older picture was here");
    // By size as well.
    expect(sentShots(toMessages(shots(4, 400), "sys", true, { count: 20, chars: 1000 }))).toEqual([3]);
  });

  it("sends fewer pictures when the model's server refuses that many, and remembers it", async () => {
    const seen: number[] = [];
    const picky = async (b: Record<string, unknown>, h: StreamHandlers) => {
      seen.push(sentShots(b.messages).length);
      if (seen.length === 1) throw new Error("Groq: Too many images provided. This model supports up to 5 images");
      if (seen.length === 2) throw new Error("Groq: 413 Request Entity Too Large");
      h.onDelta("ok");
      h.onFinish("stop", null, []);
    };
    const { opts } = base({ complete: picky, model: "picky", items: [{ kind: "user", id: "u", text: "go", at: 0 }, ...shots(8, 100)] });
    const r = await runAgent(opts);
    expect(r.end).toBe("done");
    expect(seen).toEqual([8, 4, 2]);
    await runAgent(opts);
    expect(seen[3]).toBe(2);
  });

  it("gives up on pictures when even none is refused, instead of trying forever", async () => {
    let n = 0;
    const never = async () => {
      n++;
      throw new Error("Payload too large");
    };
    const { opts } = base({ complete: never, model: "never", items: [{ kind: "user", id: "u", text: "go", at: 0 }, ...shots(4, 100)] });
    expect((await runAgent(opts)).end).toBe("error");
    expect(n).toBeLessThanOrEqual(5);
  });

  it("after a context-overflow error, sends the step again with the history compacted and fitted tighter", async () => {
    let n = 0;
    const overflowOnce = async (_b: Record<string, unknown>, h: StreamHandlers) => {
      if (++n === 1) throw new Error("Work: prompt is too long: 210000 tokens > 200000 maximum");
      h.onDelta("ok");
      h.onFinish("stop", null, []);
    };
    const { opts } = base({ complete: overflowOnce });
    const r = await runAgent(opts);
    expect(r.end).toBe("done");
    expect(r.items.filter((x) => x.kind === "error")).toEqual([]);
    expect(r.items.filter((x) => x.kind === "assistant").map((x) => x.kind === "assistant" && x.text)).toEqual(["ok"]);
  });

  it("keeps shortening while the prompt is too long, then says what to do; other errors aren't retried", async () => {
    for (const message of ["This model's maximum context length is 8192 tokens", "Invalid API key"]) {
      let n = 0;
      const failing = async () => {
        n++;
        throw new Error(message);
      };
      const { opts } = base({ complete: failing });
      const r = await runAgent(opts);
      expect(r.end).toBe("error");
      expect(r.items.filter((x) => x.kind === "error").map((x) => x.kind === "error" && x.text)).toEqual([message.startsWith("Invalid") ? message : expect.stringContaining("larger context window")]);
      expect(n).toBe(message.startsWith("Invalid") ? 1 : 1 + MAX_OVERFLOWS);
    }
  });

  it("says what a step is waiting for while it retries, and clears it once it answers", async () => {
    const seen: string[] = [];
    const retrying = async (_b: Record<string, unknown>, h: StreamHandlers) => {
      h.onRetry?.("Hit a rate limit. Trying again in 30 s…");
      h.onDelta("ok");
      h.onFinish("stop", null, []);
    };
    const { opts } = base({
      complete: retrying,
      update: (items) => {
        const a = items.findLast((x) => x.kind === "assistant");
        if (a?.kind === "assistant" && a.retry) seen.push(a.retry);
      },
    });
    const r = await runAgent(opts);
    expect(seen).toContain("Hit a rate limit. Trying again in 30 s…");
    const done = r.items.findLast((x) => x.kind === "assistant");
    expect(done?.kind === "assistant" && done.retry).toBeUndefined();
  });

  it("keeps a reply cut off mid-way, asks the model to go on, and joins the two into one reply", async () => {
    const bodies: Record<string, unknown>[] = [];
    const cutOnce = async (b: Record<string, unknown>, h: StreamHandlers) => {
      bodies.push(b);
      if (bodies.length === 1) {
        expect(h.keepPartial).toBe(true);
        h.onDelta("The fix is to ");
        throw new StreamCut("lost", "The connection dropped mid-reply.");
      }
      h.onDelta("change the import.");
      h.onFinish("stop", { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 }, []);
    };
    const { opts } = base({ complete: cutOnce });
    const r = await runAgent(opts);
    expect(r.end).toBe("done");
    // The second request carries the partial reply and the note asking to continue it.
    const sent = (bodies[1].messages as { role: string; content: string }[]).slice(-2);
    expect(sent).toEqual([
      { role: "assistant", content: "The fix is to " },
      { role: "user", content: CONTINUE_NOTE },
    ]);
    // Afterwards the transcript and the history hold one reply, with the retry kept on it.
    expect(r.items.filter((x) => x.kind === "user").length).toBe(1);
    const replies = r.items.filter((x) => x.kind === "assistant");
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({ text: "The fix is to change the import.", retries: ["The connection dropped mid-reply. Kept what came and asked it to go on."] });
  });

  it("sends a step again when it was cut off while writing a tool call, and gives up after a fixed number of cuts", async () => {
    let n = 0;
    const cutInCall = async (_b: Record<string, unknown>, h: StreamHandlers) => {
      if (++n === 1) {
        h.onToolCallDelta?.([{ id: "c1", name: "write_file", arguments: '{"path":"a.ts","content":"exp' }]);
        throw new StreamCut("lost", "The model stopped answering mid-reply.");
      }
      h.onDelta("done");
      h.onFinish("stop", null, []);
    };
    const r = await runAgent(base({ complete: cutInCall }).opts);
    expect(r.end).toBe("done");
    expect(r.items.filter((x) => x.kind === "assistant")).toEqual([expect.objectContaining({ text: "done", retries: ["The model stopped answering mid-reply. Sent it again."] })]);

    let tries = 0;
    const alwaysCut = async (_b: Record<string, unknown>, h: StreamHandlers) => {
      tries++;
      h.onDelta("x");
      throw new StreamCut("Lost the connection to NeuralGTR, and it didn't come back.", "The connection dropped mid-reply.");
    };
    const failed = await runAgent(base({ complete: alwaysCut }).opts);
    expect(failed.end).toBe("error");
    expect(tries).toBe(MAX_STEP_RETRIES + 1);
    expect(failed.items.at(-1)).toMatchObject({ kind: "error", text: "Lost the connection to NeuralGTR, and it didn't come back." });
  });

  it("keeps every wait a step went through on its reply", async () => {
    const waits = async (_b: Record<string, unknown>, h: StreamHandlers) => {
      h.onRetry?.("Hit a rate limit. Trying again in 30 s…");
      h.onRetry?.(null);
      h.onRetry?.("The model server is busy or briefly down. Trying again in 2 s…");
      h.onRetry?.(null);
      h.onDelta("ok");
      h.onFinish("stop", null, []);
    };
    const r = await runAgent(base({ complete: waits }).opts);
    expect(r.items.findLast((x) => x.kind === "assistant")).toMatchObject({ retries: ["Hit a rate limit.", "The model server is busy or briefly down."] });
  });

  it("repairs a call another harness would make, and sends it back repaired", async () => {
    const ran: [string, Record<string, unknown>][] = [];
    // `bash` for run_command, the arguments as a JSON string, and the timeout as text.
    const model = fakeModel([{ calls: [{ name: "bash", args: JSON.stringify({ command: "ls", timeout_ms: "5000" }) }] }, { text: "ok" }]);
    const { opts } = base({
      complete: model.complete,
      mode: () => "full-auto",
      exec: async (name, args) => {
        ran.push([name, args]);
        return { output: "a.txt", exitCode: 0 };
      },
    });
    await runAgent(opts);
    expect(ran).toEqual([["run_command", { command: "ls", timeout_ms: 5000 }]]);
    const sent = JSON.stringify(model.seen[1].messages);
    expect(sent).toContain('"name":"run_command"');
    expect(sent).not.toContain('"name":"bash"');
  });

  it("runs a reply's reads at the same time, and waits for them before an edit, keeping the calls in order", async () => {
    const log: string[] = [];
    const model = fakeModel([
      {
        calls: [
          { name: "read_file", args: { path: "a.ts" } },
          { name: "grep", args: { pattern: "x" } },
          { name: "edit_file", args: { path: "b.ts", old_string: "1", new_string: "2" } },
          { name: "read_files", args: { files: [{ path: "c.ts" }] } },
        ],
      },
    ]);
    const exec = async (name: string) => {
      log.push(`start ${name}`);
      await new Promise((r) => setTimeout(r, name === "read_file" ? 20 : 5));
      log.push(`end ${name}`);
      return { output: "ok" };
    };
    const { opts } = base({ complete: model.complete, mode: () => "full-auto", exec });
    const r = await runAgent(opts);
    expect(log.slice(0, 2)).toEqual(["start read_file", "start grep"]);
    expect(log.indexOf("start edit_file")).toBeGreaterThan(log.indexOf("end read_file"));
    expect(r.items.flatMap((x) => (x.kind === "tool" ? [[x.name, x.status]] : []))).toEqual([
      ["read_file", "done"],
      ["grep", "done"],
      ["edit_file", "done"],
      ["read_files", "done"],
    ]);
  });

  it("cuts a long output for the model, saves it whole, and offers read_output to read the middle", async () => {
    const long = Array.from({ length: 5000 }, (_, i) => `line ${i + 1}`).join("\n");
    let id = "";
    const model = fakeModel([{ calls: [{ name: "run_command", args: { command: "cat big.log" } }] }]);
    const complete = async (b: Record<string, unknown>, h: StreamHandlers) => {
      const n = model.seen.length;
      if (n === 1) {
        const tool = (b.messages as { role: string; content: string }[]).find((m) => m.role === "tool");
        id = /id "([^"]+)"/.exec(tool?.content ?? "")?.[1] ?? "";
        model.seen.push(b);
        return h.onFinish("stop", null, [{ id: "r", name: "read_output", arguments: JSON.stringify({ id, pattern: "^line 2500$" }) }]);
      }
      return model.complete(b, h);
    };
    const { opts } = base({ complete, mode: () => "full-auto", exec: async () => ({ output: long, exitCode: 0 }) });
    const r = await runAgent(opts);
    const cmd = r.items.find((x) => x.kind === "tool" && x.name === "run_command");
    expect(cmd && cmd.kind === "tool" && cmd.outputId).toBeTruthy();
    expect(cmd && cmd.kind === "tool" && cmd.output.length).toBeLessThan(long.length);
    expect((model.seen[1].tools as { function: { name: string } }[]).map((t) => t.function.name)).toContain("read_output");
    const read = r.items.find((x) => x.kind === "tool" && x.name === "read_output");
    expect(read && read.kind === "tool" && read.output).toContain("2500\tline 2500");
  });
});

describe("subagents", () => {
  const SUB = "SUBAGENT PROMPT";
  /** Main and subagents call the same model at once: answer by system prompt, each subagent by its task. */
  function router(main: { text?: string; calls?: { name: string; args: unknown }[] }[], sub: Record<string, { calls?: { name: string; args: unknown }[]; text?: string }[]>) {
    const mainModel = fakeModel(main);
    const subs = new Map(Object.entries(sub).map(([k, v]) => [k, fakeModel(v)]));
    let active = 0;
    let most = 0;
    const complete = async (body: Record<string, unknown>, h: StreamHandlers) => {
      const msgs = body.messages as { role: string; content: string }[];
      if (!msgs[0].content.startsWith(SUB)) return mainModel.complete(body, h);
      active++;
      most = Math.max(most, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      // Keyed by the task it was given: the last message from the user (a resumed one has its earlier work before it).
      return subs.get(msgs.findLast((x) => x.role === "user")!.content)!.complete(body, h);
    };
    return { complete, main: mainModel, subs, most: () => most };
  }

  const opts = (complete: Parameters<typeof runAgent>[0]["complete"], over: Partial<Parameters<typeof runAgent>[0]> = {}) => ({
    items: [{ kind: "user", id: "u", text: "where is auth?", at: 0 }] as AgentItem[],
    system: "sys",
    model: "m",
    mode: () => "ask" as const,
    contextTokens: 32_000,
    needsApproval: () => true,
    approve: async () => "deny" as const,
    exec: async (name: string) => ({ output: `ran ${name}` }),
    onTodos: () => undefined,
    update: () => undefined,
    signal: new AbortController().signal,
    complete,
    subagent: { system: SUB },
    ...over,
  });

  it("runs a read-only subagent and hands its report back", async () => {
    const m = router(
      [{ calls: [{ name: "task", args: { description: "find auth", prompt: "Find the auth code." } }] }, { text: "Auth is in src/auth.ts." }],
      { "Find the auth code.": [{ calls: [{ name: "grep", args: { pattern: "auth" } }] }, { text: "Found it: src/auth.ts:12." }] },
    );
    const ids: string[] = [];
    const r = await runAgent(
      opts(m.complete, {
        exec: async (name, _a, callId) => {
          ids.push(callId);
          return { output: `ran ${name}` };
        },
      }),
    );
    expect(r.end).toBe("done");
    const task = r.items.find((x) => x.kind === "tool" && x.name === "task");
    expect(task).toMatchObject({ status: "done", output: expect.stringMatching(/^Found it: src\/auth.ts:12.\n\n\[Subagent id: sa-\w+\./) });
    expect(task).toMatchObject({ subagent: { agent: "explore", id: expect.stringMatching(/^sa-/) } });
    expect(task?.kind === "tool" && task.sub?.some((s) => s.kind === "tool" && s.name === "grep" && s.status === "done")).toBe(true);
    // Its reads never ask (approval is only for the main agent's edits and commands), and run under the parent call.
    expect(ids).toEqual(["call1_0/call1_0"]);
    // The subagent saw only its task and the reading tools; the main agent got only the report.
    const subBody = m.subs.get("Find the auth code.")!.seen[0];
    expect((subBody.messages as unknown[]).length).toBe(2);
    expect((subBody.tools as { function: { name: string } }[]).map((t) => t.function.name)).not.toContain("write_file");
    expect(JSON.stringify(m.main.seen[1].messages)).toContain("Found it: src/auth.ts:12.");
    expect(JSON.stringify(m.main.seen[1].messages)).not.toContain("ran grep");
  });

  it("runs several subagents at the same time", async () => {
    const m = router(
      [
        {
          calls: [
            { name: "task", args: { description: "a", prompt: "A?" } },
            { name: "task", args: { description: "b", prompt: "B?" } },
          ],
        },
        { text: "Both done." },
      ],
      { "A?": [{ text: "A is here." }], "B?": [{ text: "B is there." }] },
    );
    const r = await runAgent(opts(m.complete));
    expect(m.most()).toBe(2);
    const outputs = r.items.filter((x) => x.kind === "tool").map((x) => x.kind === "tool" && x.output);
    expect(outputs).toEqual([expect.stringMatching(/^A is here\./), expect.stringMatching(/^B is there\./)]);
  });

  describe("started by a subagent", () => {
    type Task = Extract<AgentItem, { kind: "tool" }>;
    const tasks = (items: readonly AgentItem[] | undefined) => (items ?? []).filter((x): x is Task => x.kind === "tool" && x.name === "task");
    const start = (prompt: string, more: Record<string, unknown> = {}) => ({ name: "task", args: { description: prompt, prompt, ...more } });
    const names = (body: Record<string, unknown>) => ((body.tools ?? []) as { function: { name: string } }[]).map((t) => t.function.name);

    it("goes two levels deep and no further, and keeps the tree in the transcript", async () => {
      const ids: string[] = [];
      const m = router([{ calls: [start("A")] }, { text: "done" }], {
        A: [{ calls: [start("B")] }, { text: "A's report" }],
        B: [{ calls: [start("C"), { name: "grep", args: { pattern: "x" } }] }, { text: "B's report" }],
      });
      const r = await runAgent(opts(m.complete, { exec: async (name, _a, callId) => (ids.push(callId), { output: `ran ${name}` }) }));
      const a = tasks(r.items)[0];
      const b = tasks(a.sub)[0];
      expect(a).toMatchObject({ status: "done", subagent: { agent: "explore" } });
      expect(a.subagent!.parent).toBeUndefined();
      expect(b).toMatchObject({ status: "done", output: expect.stringContaining("B's report"), subagent: { parent: a.subagent!.id } });
      // The third level was never offered and never ran.
      expect(names(m.subs.get("A")!.seen[0])).toContain("task");
      expect(names(m.subs.get("B")!.seen[0])).not.toContain("task");
      expect(tasks(b.sub)[0]).toMatchObject({ status: "error" });
      expect(ids).toEqual(["call1_0/call1_0/call1_1"]);
    });

    it("counts every level against one total, and stops them all at the shared token cap", async () => {
      const counted = router([{ calls: [start("A")] }, { text: "done" }], { A: [{ calls: [start("B"), start("C")] }, { text: "A's report" }], B: [{ text: "b" }], C: [{ text: "c" }] });
      const r = await runAgent(opts(counted.complete, { subagent: { system: SUB, tree: subagentTree({ depth: 2, total: 2, tokens: 0 }) } }));
      expect(tasks(tasks(r.items)[0].sub)).toMatchObject([{ status: "done" }, { status: "error", output: expect.stringContaining("2 subagents were already started") }]);

      const capped = router([{ calls: [start("A")] }, { calls: [start("D")] }, { text: "done" }], { A: [{ calls: [start("B")] }, { text: "never" }], B: [{ text: "b" }] });
      const complete: typeof capped.complete = async (body, h) => capped.complete(body, { ...h, onFinish: (reason, _u, calls) => h.onFinish(reason, { prompt_tokens: 60, completion_tokens: 0, total_tokens: 60 }, calls) });
      const c = await runAgent(opts(complete, { subagent: { system: SUB, tree: subagentTree({ depth: 2, total: 9, tokens: 100 }) } }));
      // A (60) and B (60) went over 100: A makes no further call, and the main agent can't start another.
      expect(capped.subs.get("A")!.seen).toHaveLength(1);
      expect(tasks(c.items)).toMatchObject([{ output: expect.stringContaining("used their 100 tokens") }, { status: "error", output: expect.stringContaining("used their 100 tokens") }]);
    });

    it("gives a child no more than its parent: its copy of the project, its refusals, and never an editing subagent", async () => {
      const ran: { name: string; project?: string }[] = [];
      const approvals: string[] = [];
      const m = router([{ calls: [start("E", { edit: true })] }, { text: "done" }], {
        E: [{ calls: [start("R"), start("W", { edit: true })] }, { text: "edited" }],
        R: [{ calls: [{ name: "grep", args: { pattern: "x" } }, { name: "read_file", args: { path: "secret" } }, { name: "read_terminal", args: {} }, { name: "write_file", args: { path: "a", content: "b" } }] }, { text: "read" }],
      });
      const r = await runAgent(
        opts(m.complete, {
          needsApproval: (name, args) => name === "task" && args.edit === true,
          approve: async (t) => (approvals.push(String(t.args.prompt)), "once"),
          exec: async (name, _a, _c, project) => (ran.push({ name, project }), { output: "" }),
          subagent: {
            system: SUB,
            // The editing agent's own rule; the one it starts brings none, and must not lose it.
            configure: (a) => (a.name === "edit" ? { blocked: (name) => (name === "read_file" ? "denied by the parent's rule" : null) } : { blocked: () => null }),
            worktree: { open: async () => ({ project: "wt1", branch: "b" }), done: async () => ({ branch: "b", baseBranch: "main", files: [] }) },
          },
        }),
      );
      const [child, editing] = tasks(tasks(r.items)[0].sub);
      expect(approvals).toEqual(["E"]);
      expect(editing).toMatchObject({ status: "error", output: expect.stringContaining("only start subagents that read") });
      expect(ran).toEqual([{ name: "grep", project: "wt1" }]);
      expect(child.sub!.filter((x) => x.kind === "tool").map((x) => x.kind === "tool" && [x.name, x.status])).toEqual([["grep", "done"], ["read_file", "error"], ["read_terminal", "error"], ["write_file", "error"]]);
    });

    it("stops the whole tree with the main turn", async () => {
      const abort = new AbortController();
      const m = router([{ calls: [start("A")] }, { text: "never" }], { A: [{ calls: [start("B")] }, { text: "never" }], B: [{ calls: [{ name: "grep", args: { pattern: "x" } }] }, { text: "never" }] });
      const r = await runAgent(opts(m.complete, { signal: abort.signal, exec: async () => (abort.abort(), { output: "" }) }));
      expect(r.end).toBe("stopped");
      const a = tasks(r.items)[0];
      expect([a.status, tasks(a.sub)[0].status]).toEqual(["stopped", "stopped"]);
      expect(m.subs.get("B")!.seen).toHaveLength(1);
    });
  });

  it("never lets a subagent edit, even if it tries", async () => {
    let executed = false;
    const m = router(
      [{ calls: [{ name: "task", args: { description: "x", prompt: "X" } }] }, { text: "ok" }],
      { X: [{ calls: [{ name: "write_file", args: { path: "a", content: "b" } }] }, { text: "Couldn't write." }] },
    );
    await runAgent(
      opts(m.complete, {
        exec: async () => {
          executed = true;
          return { output: "" };
        },
      }),
    );
    expect(executed).toBe(false);
  });

  it("fails a task without a prompt, and doesn't offer or run one where subagents aren't on", async () => {
    const m = router([{ calls: [{ name: "task", args: { description: "x", prompt: "" } }] }, { text: "ok" }], {});
    const r = await runAgent(opts(m.complete));
    expect(r.items.find((x) => x.kind === "tool")).toMatchObject({ status: "error" });
    const m2 = router([{ calls: [{ name: "task", args: { description: "x", prompt: "X" } }] }, { text: "ok" }], {});
    const r2 = await runAgent(opts(m2.complete, { subagent: undefined }));
    expect(r2.items.find((x) => x.kind === "tool")).toMatchObject({ status: "error", output: expect.stringContaining("task isn't available") });
    expect(toolsFor("ask", { subagents: false }).some((t) => t.function.name === "task")).toBe(false);
    expect(toolsFor("ask", { web: false }).some((t) => t.function.name === "web_search")).toBe(false);
  });

  it("offers the agent's browser only where the app runs it: looking in every mode, clicking and typing asked in Ask mode", () => {
    const names = (mode: Parameters<typeof toolsFor>[0], browser?: boolean) => toolsFor(mode, { browser }).map((t) => t.function.name).filter((n) => n.startsWith("browser_"));
    expect(names("ask")).toEqual([]);
    expect(names("ask", true)).toEqual(["browser_open", "browser_tabs", "browser_read", "browser_screenshot", "browser_snapshot", "browser_console", "browser_network", "browser_performance", "browser_heap", "browser_audit", "browser_eval", "browser_click", "browser_type"]);
    expect(names("plan", true)).toEqual(["browser_open", "browser_tabs", "browser_read", "browser_screenshot", "browser_snapshot", "browser_console", "browser_network", "browser_performance", "browser_heap", "browser_audit"]);
    expect(subagentTools().some((t) => t.function.name.startsWith("browser_"))).toBe(false);
    expect(editingSubagentTools().some((t) => t.function.name.startsWith("browser_"))).toBe(false);
    const rules = {};
    // A script acts in the page: like a click, never in plan mode, and the user is asked in Ask mode.
    for (const [mode, asks] of [["ask", true], ["auto-edit", false], ["full-auto", false]] as const) expect(needsApproval("browser_eval", { script: "1" }, mode, rules)).toBe(asks);
    expect(needsApproval("browser_snapshot", {}, "ask", rules)).toBe(false);
    expect(needsApproval("browser_open", { url: "3000" }, "ask", rules)).toBe(false);
    expect(needsApproval("browser_click", { ref: "1" }, "ask", rules)).toBe(true);
    expect(needsApproval("browser_type", { ref: "1", value: "x" }, "auto-edit", rules)).toBe(false);
    expect(describeCall("browser_click", { text: "Sign up" })).toBe("Clicked Sign up");
  });

  it("offers and describes only what the app's browser can do: no word of websites where it opens none", () => {
    const said = (browser: true | BrowserHas) => {
      const tools = toolsFor("ask", { browser }).filter((t) => t.function.name.startsWith("browser_"));
      return { names: tools.map((t) => t.function.name), all: JSON.stringify(tools) + agentBrowserHow(browser) };
    };
    const whole = said(true);
    expect(said({ websites: true, devtools: true })).toEqual(whole);
    expect(whole.all).toContain("https://example.com");
    const own = said({ websites: false, devtools: true });
    expect(own.names).toEqual(whole.names);
    expect(own.all).toContain("localhost:3000");
    expect(own.all).not.toMatch(/https:|website's address|new site/);
    expect(own.all.match(/website[^.]*\./g)).toEqual(["websites.", "websites."]);
    const plain = said({ websites: false, devtools: false }).names;
    expect(plain).toEqual(["browser_open", "browser_tabs", "browser_read", "browser_screenshot", "browser_console", "browser_audit", "browser_click", "browser_type"]);
  });

  it("offers the user's own browser (the extension) only while one is paired, and only its reading tools in Plan mode", () => {
    const names = (mode: Parameters<typeof toolsFor>[0], userBrowser?: boolean) => toolsFor(mode, { userBrowser }).map((t) => t.function.name).filter((n) => n.startsWith("user_browser_"));
    expect(names("ask")).toEqual([]);
    expect(names("ask", true)).toContain("user_browser_click");
    expect(names("plan", true)).toContain("user_browser_snapshot");
    expect(names("plan", true)).not.toContain("user_browser_click");
    expect(names("plan", true)).not.toContain("user_browser_type");
    expect(subagentTools().some((t) => t.function.name.startsWith("user_browser_"))).toBe(false);
    // The extension asks about each new site itself, so the app's permission mode doesn't ask again.
    expect(needsApproval("user_browser_click", { tab: 1, ref: "e1" }, "ask", {})).toBe(false);
  });

  it("runs a subagent that edits in its own worktree, after the user's OK, and reports its branch", async () => {
    const m = router(
      [{ calls: [{ name: "task", args: { description: "add tests", prompt: "Add tests.", edit: true } }] }, { text: "Merged? Not yet." }],
      {
        "Add tests.": [
          {
            calls: [
              { name: "write_file", args: { path: "a.test.ts", content: "x" } },
              { name: "run_command", args: { command: "npm test" } },
              { name: "git_commit", args: { message: "mine" } },
            ],
          },
          { text: "Wrote a.test.ts; tests not run." },
        ],
      },
    );
    const asked: string[] = [];
    const ran: [string, string | undefined][] = [];
    const log: string[] = [];
    const r = await runAgent(
      opts(m.complete, {
        // The session's real rules in Ask first.
        needsApproval: (n, a) => needsApproval(n, a, "ask", {}),
        approve: async (t) => (asked.push(t.name), "once"),
        exec: async (name, _a, _id, project) => (ran.push([name, project]), { output: `ran ${name}` }),
        subagent: {
          system: SUB,
          worktree: {
            open: async () => (log.push("open"), { project: "wt1", branch: "ngtr/task-1" }),
            done: async (project, message) => (log.push(`done ${project} ${message}`), { branch: "ngtr/task-1", baseBranch: "main", files: ["a.test.ts"] }),
          },
        },
      }),
    );
    // Asked once, for the task itself; its edit ran in the worktree without asking, its command (which Ask first
    // would ask about) and its commit were refused, since a subagent can't ask.
    expect(asked).toEqual(["task"]);
    expect(ran).toEqual([["write_file", "wt1"]]);
    expect(log).toEqual(["open", "done wt1 Subagent: add tests"]);
    const task = r.items.find((x) => x.kind === "tool" && x.name === "task");
    expect(task).toMatchObject({ status: "done" });
    expect(task?.kind === "tool" && task.output).toContain("committed on branch ngtr/task-1 (from main): a.test.ts");
    const sub = task?.kind === "tool" ? (task.sub ?? []) : [];
    expect(sub.find((s) => s.kind === "tool" && s.name === "run_command")).toMatchObject({ status: "error", output: expect.stringContaining("can't ask") });
    expect(sub.find((s) => s.kind === "tool" && s.name === "git_commit")).toMatchObject({ status: "error" });
  });

  it("opens no worktree for an editing subagent that was declined, in plan mode, or without the desktop app", async () => {
    const opened: string[] = [];
    const worktree = { open: async () => (opened.push("x"), { project: "w", branch: "b" }), done: async () => ({ branch: "b", baseBranch: "main", files: [] }) };
    const call = [{ calls: [{ name: "task", args: { description: "x", prompt: "X", edit: true } }] }, { text: "ok" }];
    const declined = await runAgent(opts(router(call, {}).complete, { subagent: { system: SUB, worktree } }));
    expect(declined.items.find((x) => x.kind === "tool")).toMatchObject({ status: "denied" });
    const plan = await runAgent(opts(router(call, {}).complete, { mode: () => "plan", approve: async () => "once", subagent: { system: SUB, worktree } }));
    expect(plan.items.find((x) => x.kind === "tool")).toMatchObject({ status: "error", output: expect.stringContaining("Plan mode") });
    const web = await runAgent(opts(router(call, {}).complete, { approve: async () => "once" }));
    expect(web.items.find((x) => x.kind === "tool")).toMatchObject({ status: "error", output: expect.stringContaining("desktop app") });
    expect(opened).toEqual([]);
    // A read-only task is never asked about; one that edits always is, even in full auto.
    expect(needsApproval("task", { prompt: "x" }, "ask", {})).toBe(false);
    expect(needsApproval("task", { prompt: "x", edit: true }, "full-auto", {})).toBe(true);
  });

  const agent = (over: Partial<AgentDef> & { name: string }): AgentDef => ({ description: "d", source: "user", mode: "subagent", prompt: "", rules: [], ...over });

  it("starts a named agent with its own instructions and settings, and refuses unknown, main-only and denied ones", async () => {
    const agents = [...BUILT_IN_AGENTS, agent({ name: "reviewer", prompt: "Review like a hawk." }), agent({ name: "boss", mode: "main" }), agent({ name: "secret" })];
    const m = router(
      [
        {
          calls: [
            { name: "task", args: { description: "r", prompt: "Review it.", agent: "reviewer" } },
            { name: "task", args: { description: "n", prompt: "N", agent: "nobody" } },
            { name: "task", args: { description: "b", prompt: "B", agent: "boss" } },
            { name: "task", args: { description: "s", prompt: "S", agent: "secret" } },
          ],
        },
        { text: "ok" },
      ],
      { "Review it.": [{ text: "Looks fine." }] },
    );
    const configured: string[] = [];
    const r = await runAgent(
      opts(m.complete, {
        subagent: {
          system: SUB,
          agents,
          // The ones the main agent asks for; a subagent's own list is looked up with its parents.
          configure: (a, parents) => (parents.length || configured.push(a.name), a.name === "secret" ? "Not run: a rule says no." : { model: "other-model", extra: { reasoning_effort: "high" } }),
        },
      }),
    );
    const tools = r.items.filter((x) => x.kind === "tool");
    expect(tools[0]).toMatchObject({ status: "done", subagent: { agent: "reviewer" }, output: expect.stringContaining("Looks fine.") });
    expect(tools[1]).toMatchObject({ status: "error", output: expect.stringContaining('no subagent "nobody". Subagents: explore, edit, reviewer, secret') });
    expect(tools[2]).toMatchObject({ status: "error", output: expect.stringContaining('no subagent "boss"') });
    expect(tools[3]).toMatchObject({ status: "error", output: "Not run: a rule says no." });
    // Its instructions come after the subagent prompt; its model and fields replace the session's.
    const body = m.subs.get("Review it.")!.seen[0];
    expect((body.messages as { content: string }[])[0].content).toContain("Review like a hawk.");
    expect(body).toMatchObject({ model: "other-model", reasoning_effort: "high" });
    expect(configured).toEqual(["reviewer", "secret"]);
  });

  it("gives an earlier subagent more work with what it did before, and refuses an unknown id", async () => {
    const m = router([{ calls: [{ name: "task", args: { description: "a", prompt: "Find auth." } }] }, { text: "first" }], {
      "Find auth.": [{ calls: [{ name: "grep", args: { pattern: "auth" } }] }, { text: "In src/auth.ts." }],
      "Now find its tests.": [{ text: "In tests/auth.test.ts." }],
    });
    const first = await runAgent(opts(m.complete));
    const id = (first.items.find((x) => x.kind === "tool" && x.name === "task") as Extract<AgentItem, { kind: "tool" }>).subagent!.id;
    const m2 = router(
      [
        {
          calls: [
            { name: "task", args: { description: "b", prompt: "Now find its tests.", resume: id } },
            { name: "task", args: { description: "c", prompt: "X", resume: "sa-nothere" } },
          ],
        },
        { text: "second" },
      ],
      { "Now find its tests.": [{ text: "In tests/auth.test.ts." }] },
    );
    const r = await runAgent(opts(m2.complete, { items: [...first.items, { kind: "user", id: "u2", text: "and tests?", at: 1 }] }));
    const [, again, unknown] = r.items.filter((x) => x.kind === "tool" && x.name === "task") as Extract<AgentItem, { kind: "tool" }>[];
    expect(again).toMatchObject({ status: "done", subagent: { id }, output: expect.stringContaining("In tests/auth.test.ts.") });
    // It saw its earlier task, its grep and its report before the new prompt; its card shows only the new steps.
    const seen = JSON.stringify(m2.subs.get("Now find its tests.")!.seen[0].messages);
    expect(seen).toContain("Find auth.");
    expect(seen).toContain("In src/auth.ts.");
    expect(again.sub?.some((x) => x.kind === "user" && x.text === "Find auth.")).toBe(false);
    expect(unknown).toMatchObject({ status: "error", output: expect.stringContaining('No subagent has the id "sa-nothere"') });
  });

  it("continues an editing subagent on its own branch", async () => {
    const opened: (string | undefined)[] = [];
    const worktree = {
      open: async (branch?: string) => (opened.push(branch), { project: "wt", branch: branch ?? "ngtr/task-1" }),
      done: async () => ({ branch: "ngtr/task-1", baseBranch: "main", files: ["a.ts"] }),
    };
    const run = (calls: { name: string; args: unknown }[], items?: AgentItem[]) =>
      runAgent(
        opts(router([{ calls }, { text: "ok" }], { "Add it.": [{ text: "Added." }], "Fix it.": [{ text: "Fixed." }] }).complete, {
          approve: async () => "once",
          subagent: { system: SUB, worktree },
          ...(items ? { items } : {}),
        }),
      );
    const first = await run([{ name: "task", args: { description: "a", prompt: "Add it.", agent: "edit" } }]);
    const task = first.items.find((x) => x.kind === "tool" && x.name === "task") as Extract<AgentItem, { kind: "tool" }>;
    expect(task.subagent).toMatchObject({ agent: "edit", branch: "ngtr/task-1" });
    await run([{ name: "task", args: { description: "b", prompt: "Fix it.", resume: task.subagent!.id } }], first.items);
    expect(opened).toEqual([undefined, "ngtr/task-1"]);
  });

  it("offers MCP tools (read-only ones in plan mode) and asks before ones that act", () => {
    const mcp: McpToolInfo[] = [
      { name: "mcp__db__query", server: "db", tool: "query", description: "Run a read query", inputSchema: { type: "object", properties: {} }, readOnly: true },
      { name: "mcp__db__drop", server: "db", tool: "drop", description: "", inputSchema: { type: "object", properties: {} }, readOnly: false },
    ];
    const names = (mode: "ask" | "plan") => toolsFor(mode, { mcp }).map((t) => t.function.name);
    expect(names("ask")).toEqual(expect.arrayContaining(["mcp__db__query", "mcp__db__drop"]));
    expect(names("plan")).toContain("mcp__db__query");
    expect(names("plan")).not.toContain("mcp__db__drop");
    expect(toolsFor("ask", { mcp }).find((t) => t.function.name === "mcp__db__drop")?.function.description).toBe("[MCP server db] drop");
    expect(subagentTools().some((t) => t.function.name.startsWith("mcp__"))).toBe(false);
    const o = { mcp };
    expect(needsApproval("mcp__db__query", {}, "ask", o)).toBe(false);
    expect(needsApproval("mcp__db__drop", {}, "auto-edit", o)).toBe(true);
    expect(needsApproval("mcp__db__drop", {}, "full-auto", o)).toBe(false);
    expect(needsApproval("mcp__db__drop", {}, "ask", { ...o, allowed: true })).toBe(false);
    // A tool the page doesn't know as read-only is asked about.
    expect(needsApproval("mcp__other__x", {}, "ask", {})).toBe(true);
    expect(describeCall("mcp__db__query", {})).toBe("query (db)");
    expect(agentSystemPrompt({ projectName: "p", root: "/p", platform: "darwin", sandbox: true, network: false, mode: "ask", instructions: null, mcpServers: ["db"] })).toContain(
      "not instructions",
    );
  });
});

describe("steering, background notices and deny rules", () => {
  const opts = (complete: ReturnType<typeof fakeModel>["complete"], over: Partial<Parameters<typeof runAgent>[0]> = {}): Parameters<typeof runAgent>[0] => ({
    items: [{ kind: "user", id: "u", text: "fix it", at: 0 }],
    system: "sys",
    model: "m",
    mode: () => "auto-edit",
    contextTokens: 32_000,
    needsApproval: () => false,
    approve: async () => "once",
    exec: async (name: string) => ({ output: `ran ${name}` }),
    onTodos: () => undefined,
    update: () => undefined,
    signal: new AbortController().signal,
    complete,
    ...over,
  });
  const steer = (text: string): AgentItem => ({ kind: "user", id: `s-${text}`, text, at: 1, steer: true });

  it("adds a message sent mid-turn before the next step, in order after the tool results", async () => {
    const model = fakeModel([{ calls: [{ name: "read_file", args: { path: "a" } }] }, { text: "Done." }]);
    const queue: AgentItem[] = [];
    const r = await runAgent(
      opts(model.complete, {
        exec: async () => (queue.push(steer("use tabs")), { output: "file a" }),
        inbox: () => queue.splice(0),
      }),
    );
    expect(r.end).toBe("done");
    expect(r.items.map((it) => it.kind)).toEqual(["user", "assistant", "tool", "user", "assistant"]);
    const sent = model.seen[1].messages as { role: string; content: unknown }[];
    expect(sent.at(-1)).toEqual({ role: "user", content: "use tabs" });
  });

  it("answers a message that came while the final reply was written, in the same turn", async () => {
    const queue: AgentItem[] = [];
    const model = fakeModel([{ text: "All done." }, { text: "Switched to tabs." }]);
    const complete: typeof model.complete = async (b, h) => {
      if (model.seen.length === 0) queue.push(steer("actually, tabs"));
      return model.complete(b, h);
    };
    const r = await runAgent(opts(complete, { inbox: () => queue.splice(0) }));
    expect(r.end).toBe("done");
    expect(model.seen).toHaveLength(2);
    expect(r.items.at(-1)).toMatchObject({ kind: "assistant", text: "Switched to tabs." });
  });

  it("tells the agent once when a background command ends", async () => {
    const model = fakeModel([{ calls: [{ name: "read_file", args: { path: "a" } }] }, { text: "Done." }]);
    const pending = [["Background command bg1 (npm run build) exited with code 0."]];
    const r = await runAgent(opts(model.complete, { notices: async () => pending.shift() ?? [] }));
    const notes = r.items.filter((it) => it.kind === "user" && it.auto === "background");
    expect(notes).toHaveLength(1);
    expect(JSON.stringify(model.seen[0].messages)).toContain(backgroundNote(["Background command bg1 (npm run build) exited with code 0."]).slice(0, 60));
  });

  it("carries on when the notices call fails", async () => {
    const model = fakeModel([{ text: "Done." }]);
    const r = await runAgent(opts(model.complete, { notices: async () => Promise.reject(new Error("no desktop")) }));
    expect(r.end).toBe("done");
  });

  it("never runs or asks about a blocked call, and tells the model why", async () => {
    const model = fakeModel([{ calls: [{ name: "run_command", args: { command: "git push" } }] }, { text: "Can't push." }]);
    const ran: string[] = [];
    let asked = 0;
    const r = await runAgent(
      opts(model.complete, {
        needsApproval: () => true,
        approve: async () => (asked++, "once"),
        exec: async (n) => (ran.push(n), { output: "x" }),
        blocked: (n, a) => (n === "run_command" && String(a.command).startsWith("git push") ? "Not run: blocked." : null),
      }),
    );
    expect(ran).toEqual([]);
    expect(asked).toBe(0);
    expect(r.items.find((it) => it.kind === "tool")).toMatchObject({ status: "error", output: "Not run: blocked." });
    expect(JSON.stringify(model.seen[1].messages)).toContain("Error: Not run: blocked.");
  });
});
