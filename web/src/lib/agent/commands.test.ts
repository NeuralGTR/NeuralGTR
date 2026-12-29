import { describe, expect, it } from "vitest";

import { allSkills, builtInSkill, matchCommands, parseCommand, skillMessage, slashCommands, type CustomList } from "./commands";
import { shownInstructions, touchedPaths, withInstructions } from "./instructions";
import type { AgentItem } from "./loop";
import { agentSystemPrompt } from "./prompt";
import { describeCall, subagentTools, toolsFor } from "./tools";

const custom: CustomList = {
  commands: [
    { name: "ship", description: "Test, then commit", source: "project" },
    { name: "review", description: "shadowed by the built-in", source: "user" },
  ],
  skills: [{ name: "release", description: "Cut a release", source: "project" }],
};

describe("slash commands", () => {
  it("lists skills (built-in, replaced by yours of the same name), then app commands, then custom commands", () => {
    const withOwnReview: CustomList = { ...custom, skills: [...custom.skills, { name: "review", description: "our review", source: "project" }] };
    const all = slashCommands(withOwnReview);
    const names = all.map((c) => c.name);
    expect(names[0]).toBe("init");
    expect(names.filter((n) => n === "review")).toHaveLength(1);
    expect(all.find((c) => c.name === "review")).toMatchObject({ kind: "skill", source: "project", description: "our review" });
    expect(all.find((c) => c.name === "ship")?.kind).toBe("command");
    expect(all.find((c) => c.name === "import-skill")?.kind).toBe("app");
    expect(slashCommands(custom, { off: new Set(["test", "release"]) }).map((c) => c.name)).not.toContain("test");
  });
  it("matches by prefix first, then by name or description, only while the name is typed", () => {
    const all = slashCommands(custom);
    expect(matchCommands("/te", all)[0].name).toBe("test");
    expect(matchCommands("/release", all).map((c) => c.name)).toEqual(["release"]);
    expect(matchCommands("/", all)).toHaveLength(all.length);
    expect(matchCommands("/test now", all)).toEqual([]);
    expect(matchCommands("fix it", all)).toEqual([]);
  });
  it("runs built-in and own skills the same way, and app commands in the app", () => {
    expect(parseCommand("/review the auth code", custom)).toEqual({ kind: "skill", name: "review", args: "the auth code" });
    expect(parseCommand("/goal make the build pass", custom)).toEqual({ kind: "goal", objective: "make the build pass" });
    expect(parseCommand("/release v2.1", custom)).toEqual({ kind: "skill", name: "release", args: "v2.1" });
    expect(parseCommand("/review", null, new Set(["review"]))).toBeNull();
    expect(parseCommand("/review", custom, new Set(["review"]))).toEqual({ kind: "custom", name: "review", args: "" });
    expect(parseCommand("/plan add dark mode", null)).toEqual({ kind: "send", text: "add dark mode", mode: "plan" });
    expect(parseCommand("/plan", null)).toEqual({ kind: "mode", mode: "plan" });
    expect(parseCommand("/new", null)).toEqual({ kind: "new" });
    expect(parseCommand("/btw what does this regex match?", null)).toEqual({ kind: "side", question: "what does this regex match?" });
    expect(parseCommand("/btw", null)).toEqual({ kind: "side", question: "" });
    expect(parseCommand("/export-skill release", null)).toEqual({ kind: "export-skill", name: "release" });
    expect(parseCommand("/export-skill", null)).toEqual({ kind: "skills" });
    expect(parseCommand("/ship the parser", custom)).toEqual({ kind: "custom", name: "ship", args: "the parser" });
    expect(parseCommand("/unknown", custom)).toBeNull();
    expect(parseCommand("fix /etc/hosts", custom)).toBeNull();
  });
  it("puts a skill's instructions and the task in the message", () => {
    const m = skillMessage("release", 'Skill "release". Follow these instructions:\n\nBump it.', "v2.1");
    expect(m).toBe('Use the skill "release". Its instructions:\n\nBump it.\n\nTask: v2.1');
    expect(builtInSkill("review", null)?.body).toMatch(/Don't change any files/);
    expect(builtInSkill("review", { commands: [], skills: [{ name: "review", description: "", source: "user" }] })).toBeUndefined();
  });
});

describe("skills", () => {
  it("offers the skill tool only when there are skills, subagents too", () => {
    expect(toolsFor("ask").map((t) => t.function.name)).not.toContain("skill");
    expect(toolsFor("ask", { skills: true }).map((t) => t.function.name)).toContain("skill");
    expect(toolsFor("plan", { skills: true }).map((t) => t.function.name)).toContain("skill");
    expect(subagentTools({ skills: true }).map((t) => t.function.name)).toContain("skill");
    expect(describeCall("skill", { name: "release" })).toBe("Loaded the skill release");
  });
  it("has built-ins in the list, minus the ones turned off", () => {
    expect(allSkills(null).map((s) => s.name)).toContain("create-skill");
    expect(allSkills(custom, new Set(["init"])).map((s) => s.name)).not.toContain("init");
  });
  it("lists skills in the prompt", () => {
    const base = { projectName: "p", root: "/p", platform: "darwin", sandbox: true, network: false, mode: "ask" as const, instructions: null };
    const p = agentSystemPrompt({ ...base, skills: custom.skills });
    expect(p).toContain("- release: Cut a release");
    expect(p).toMatch(/load it with the skill tool first/);
    expect(agentSystemPrompt(base)).not.toContain("Skills:");
  });
});

describe("subfolder AGENTS.md", () => {
  it("knows which arguments are paths", () => {
    expect(touchedPaths("move_file", { from: "a/x.ts", to: "b/x.ts" })).toEqual(["a/x.ts", "b/x.ts"]);
    expect(touchedPaths("run_command", { command: "ls" })).toEqual([]);
    expect(touchedPaths("list_dir", { path: "." })).toEqual([]);
  });
  it("adds each file once per session, remembering ones shown earlier", () => {
    const seen = new Set<string>();
    const found = [{ path: "web/AGENTS.md", text: "Use npm." }];
    const out = withInstructions("1\tcode", found, seen);
    expect(out).toContain("[Instructions from web/AGENTS.md, for files in web/.");
    expect(out).toContain("Use npm.");
    expect(withInstructions("again", found, seen)).toBe("again");
    const items: AgentItem[] = [{ kind: "tool", id: "t", callId: "c", name: "read_file", args: {}, status: "done", output: out }];
    expect([...shownInstructions(items)]).toEqual(["web/AGENTS.md"]);
  });
});

describe("skills of MCP servers", () => {
  const list: CustomList = { skills: [{ name: "Team:release", description: "x", source: "mcp" }], commands: [] };
  it("are found by typing their server or name, and loaded by the agent so the user is asked", () => {
    expect(matchCommands("/team:re", slashCommands(list)).map((c) => [c.name, c.source])).toEqual([["Team:release", "mcp"]]);
    expect(matchCommands("/release", slashCommands(list)).map((c) => c.name)).toContain("Team:release");
    expect(parseCommand("/team:release v2", list)).toEqual({ kind: "send", text: 'Load the skill "Team:release" with the skill tool and use it.\n\nTask: v2' });
    expect(parseCommand("/team:other", list)).toBeNull();
    expect(parseCommand("/team:release", list, new Set(["Team:release"]))).toBeNull();
  });
});
