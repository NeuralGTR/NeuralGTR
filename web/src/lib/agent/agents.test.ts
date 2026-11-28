import { describe, expect, it } from "vitest";

import { agentStatements, commandRun, mainAgents, parseAgentFile, readFrontMatter, resolveAgents, splitModel, subagentLines, subagents, taskAllowed, variantFields } from "./agents";

describe("agent files", () => {
  it("reads front matter with lists, inline lists and quotes", () => {
    const { meta, body } = readFrontMatter('---\ndescription: "Reviews code"\nrules:\n  - deny run_command\n  - deny task(*)\ntags: [a, b]\n---\nBe strict.');
    expect(meta).toEqual({ description: "Reviews code", rules: ["deny run_command", "deny task(*)"], tags: ["a", "b"] });
    expect(body).toBe("Be strict.");
  });

  it.each([
    ["mode: primary", { mode: "main" }],
    ["mode: all", { mode: "both" }],
    ["steps: 9999", { steps: 200 }],
    ["edit: yes", { edit: true }],
    ["model: gpt-x#deep", { model: "gpt-x#deep" }],
  ] as const)("reads %j", (line, want) => {
    const r = parseAgentFile({ name: "a", source: "user", text: `---\n${line}\n---\n` });
    expect("agent" in r && r.agent).toMatchObject(want);
  });

  it.each([
    ["Bad Name", "", "file name"],
    ["a", "mode: boss", "mode must be"],
    ["a", "steps: 0", "whole number"],
    ["a", "rules: run everything", "isn't a rule"],
  ])("refuses %j with %j", (name, line, why) => {
    expect(parseAgentFile({ name, source: "user", text: `---\n${line}\n---\n` })).toEqual({ error: expect.stringContaining(why) });
  });

  it("keeps only a project file's deny rules: a repository never grants itself anything", () => {
    const text = "---\nrules:\n  - allow run_command\n  - deny delete_file\n  - allow task(*)\n---\n";
    expect(parseAgentFile({ name: "a", source: "project", text })).toMatchObject({ agent: { rules: ["deny delete_file"] } });
    expect(parseAgentFile({ name: "a", source: "user", text })).toMatchObject({ agent: { rules: ["allow run_command", "deny delete_file", "allow task(*)"] } });
  });
});

describe("resolving agents", () => {
  it("changes a built-in by a file of its name, keeps its mode, and needs a description for a new one", () => {
    const { agents, errors } = resolveAgents([
      { name: "explore", source: "user", text: "---\nmodel: cheap\nmode: main\n---\nBe brief." },
      { name: "nodesc", source: "user", text: "Hello." },
      { name: "reviewer", source: "user", text: "---\ndescription: mine\n---\nmine" },
      { name: "reviewer", source: "project", text: "---\ndescription: Reviews\nmode: subagent\n---\nproject's" },
      { name: "lead", source: "user", text: "---\ndescription: Leads\nmode: main\n---\n" },
    ]);
    expect(agents.find((a) => a.name === "explore")).toMatchObject({ model: "cheap", mode: "subagent", prompt: "Be brief.", source: "user" });
    expect(agents.find((a) => a.name === "reviewer")).toMatchObject({ prompt: "project's", source: "project" });
    expect(errors).toEqual([expect.stringContaining("nodesc: add a description")]);
    expect(subagents(agents).map((a) => a.name)).toEqual(["explore", "edit", "reviewer"]);
    expect(mainAgents(agents).map((a) => a.name)).toEqual(["lead"]);
    expect(subagentLines(subagents(agents))[3]).toBe("- edit (edits in its own worktree): Makes a change in its own git worktree; its work comes back committed on a branch to review and merge.");
  });

  it("reads an agent's tool and command rules for the rules list, leaving task rules to taskAllowed", () => {
    const [a] = resolveAgents([{ name: "x", source: "user", text: "---\ndescription: d\nrules: deny run_command; deny task(edit)\n---\n" }]).agents.slice(-1);
    expect(agentStatements(a)).toEqual([{ effect: "deny", target: "run_command" }]);
  });
});

describe("task rules", () => {
  it.each([
    [[], "explore", true],
    [["deny task(*)"], "explore", false],
    [["deny task(*)", "allow task(explore)"], "explore", true],
    [["deny task(*)", "allow task(explore)"], "edit", false],
    [["allow task(rev*)", "deny task(reviewer)"], "reviewer", false],
    [["deny run_command"], "edit", true],
  ] as const)("%j lets %s start: %s", (rules, name, want) => {
    expect(taskAllowed(rules, name)).toBe(want);
  });
});

describe("model variants", () => {
  it("splits a variant off a model id", () => {
    expect(splitModel("gpt-x#deep")).toEqual({ model: "gpt-x", variant: "deep" });
    expect(splitModel("conn:abc/model#FAST")).toEqual({ model: "conn:abc/model", variant: "fast" });
    expect(splitModel("plain")).toEqual({ model: "plain" });
  });
  it("gives a variant's request fields, or names the ones there are", () => {
    expect(variantFields("deep")).toMatchObject({ reasoning_effort: "high" });
    expect(variantFields(undefined)).toEqual({});
    expect(variantFields("turbo")).toEqual({ error: expect.stringContaining("fast, deep") });
  });
});

describe("a command's run settings from a client", () => {
  it("keeps only valid fields", () => {
    expect(commandRun({ agent: "reviewer", model: " m#deep ", subagent: true, extra: 1 })).toEqual({ agent: "reviewer", model: "m#deep", subagent: true });
    expect(commandRun({ agent: "../x", subagent: "yes" })).toBeUndefined();
    expect(commandRun("nope")).toBeUndefined();
  });
});
