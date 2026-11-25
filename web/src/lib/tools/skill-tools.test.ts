import { beforeEach, describe, expect, it } from "vitest";

import { setSkillOff } from "@/lib/agent/skill-settings";

import { CHAT_SKILLS, chatSkills, loadChatSkill, parseSkillCommand, ranSkillPrompt, skillsPrompt } from "./skill-tools";
import { browserSkills, deleteBrowserSkill, saveBrowserSkill } from "./skill-store";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;
});

describe("chat skills", () => {
  it("lists the built-ins and your own, yours replacing a built-in of the same name, minus turned-off ones", async () => {
    saveBrowserSkill({ name: "Weekly Report", description: "Write my weekly report", body: "1. List what shipped." });
    saveBrowserSkill({ name: "translate", description: "Mine", body: "Always into Turkish." });
    setSkillOff("brainstorm", true);
    const list = await chatSkills();
    expect(list.map((s) => s.name)).toEqual([...CHAT_SKILLS.map((s) => s.name).filter((n) => n !== "translate" && n !== "brainstorm"), "translate", "weekly-report"]);
    expect(await loadChatSkill("translate")).toBe("Always into Turkish.");
    expect(await loadChatSkill("summarize")).toContain("main point");
    await expect(loadChatSkill("brainstorm")).rejects.toThrow(/No skill named brainstorm/);
  });

  it("saves, renames and deletes skills in the browser", () => {
    expect(() => saveBrowserSkill({ name: "!!", description: "", body: "x" })).toThrow(/name/);
    expect(() => saveBrowserSkill({ name: "a", description: "", body: " " })).toThrow(/instructions/);
    saveBrowserSkill({ name: "a", description: "d", body: "b" });
    saveBrowserSkill({ name: "b", description: "d", body: "b2", previous: "a" });
    expect(browserSkills().map((s) => s.name)).toEqual(["b"]);
    saveBrowserSkill({ name: "c", description: "", body: "x" });
    expect(() => saveBrowserSkill({ name: "c", description: "", body: "y", previous: "b" })).toThrow(/already/);
    deleteBrowserSkill("b");
    expect(browserSkills().map((s) => s.name)).toEqual(["c"]);
  });

  it("parses /name and builds the prompts", () => {
    const list = [{ name: "summarize", description: "Sum it up", source: "built-in" as const }];
    expect(parseSkillCommand("/summarize  this page", list)).toEqual({ name: "summarize", args: "this page" });
    expect(parseSkillCommand("/nope x", list)).toBeNull();
    expect(parseSkillCommand("summarize", list)).toBeNull();
    expect(skillsPrompt(list)).toContain("- summarize: Sum it up");
    expect(skillsPrompt([])).toBe("");
    expect(ranSkillPrompt("summarize", "Do it.")).toContain("/summarize");
  });
});

describe("SKILL.md files", () => {
  it("round-trips a skill and reads folded descriptions", async () => {
    const { parseSkillMarkdown, skillMarkdown } = await import("./skill-store");
    const s = { name: "notes", description: 'Take "notes"', body: "Step 1." };
    expect(parseSkillMarkdown(skillMarkdown(s), "x")).toEqual(s);
    expect(parseSkillMarkdown("---\nname: PDF Tools\ndescription: >\n  Read and fill\n  PDF forms.\n---\nUse it.", "x")).toEqual({ name: "pdf-tools", description: "Read and fill PDF forms.", body: "Use it." });
    expect(parseSkillMarkdown("Just steps.", "My Skill")).toEqual({ name: "my-skill", description: "", body: "Just steps." });
  });
});
