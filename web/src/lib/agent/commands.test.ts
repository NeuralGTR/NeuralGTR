import { describe, expect, it } from "vitest";

import { fillCommand, matchCommands, parseCommand, slashCommands, type CustomList } from "./commands";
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
  it("lists built-ins, then custom commands, then skills, without duplicates", () => {
    const all = slashCommands(custom);
    const names = all.map((c) => c.name);
    expect(names.slice(0, 3)).toEqual(["init", "review", "test"]);
    expect(names.filter((n) => n === "review")).toHaveLength(1);
    expect(all.find((c) => c.name === "ship")?.kind).toBe("command");
    expect(all.find((c) => c.name === "release")?.kind).toBe("skill");
    expect(slashCommands(null, { sandbox: false }).map((c) => c.name)).not.toContain("full-auto");
  });
  it("matches by prefix first, then by name or description, only while the name is typed", () => {
    const all = slashCommands(custom);
    expect(matchCommands("/te", all)[0].name).toBe("test");
    expect(matchCommands("/release", all).map((c) => c.name)).toEqual(["release"]);
    expect(matchCommands("/", all)).toHaveLength(all.length);
    expect(matchCommands("/test now", all)).toEqual([]);
    expect(matchCommands("fix it", all)).toEqual([]);
  });
  it("turns built-ins into prompts or app actions", () => {
    expect(parseCommand("/review the auth code", custom)).toMatchObject({ kind: "send", text: expect.stringMatching(/Don't change any files[\s\S]*Focus on: the auth code/) });
    expect(parseCommand("/plan add dark mode", null)).toEqual({ kind: "send", text: "add dark mode", mode: "plan" });
    expect(parseCommand("/plan", null)).toEqual({ kind: "mode", mode: "plan" });
    expect(parseCommand("/new", null)).toEqual({ kind: "new" });
    expect(parseCommand("/init", null)).toMatchObject({ kind: "send", text: expect.stringContaining("AGENTS.md") });
  });
  it("runs custom commands and skills, and leaves other text alone", () => {
    expect(parseCommand("/ship the parser", custom)).toEqual({ kind: "custom", name: "ship", args: "the parser" });
    expect(parseCommand("/release v2.1", custom)).toMatchObject({ kind: "send", text: expect.stringMatching(/skill "release"[\s\S]*Task: v2\.1/) });
    expect(parseCommand("/unknown", custom)).toBeNull();
    expect(parseCommand("fix /etc/hosts", custom)).toBeNull();
  });
  it("fills $ARGUMENTS, or adds the text at the end", () => {
    expect(fillCommand("Test $ARGUMENTS now", "web")).toBe("Test web now");
    expect(fillCommand("Do it.", "carefully")).toBe("Do it.\n\ncarefully");
    expect(fillCommand("Do it.", "")).toBe("Do it.");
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
