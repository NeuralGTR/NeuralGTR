import { describe, expect, it } from "vitest";

import { parseWrittenSkill, skillWriterPrompt } from "./skill-writer";

describe("skill writer", () => {
  it("asks for a SKILL.md, and for changes when improving one", () => {
    const p = skillWriterPrompt("plan meals", "chat");
    expect(p).toContain("The skill the user wants: plan meals");
    expect(p).toContain("chat assistant");
    const q = skillWriterPrompt("add a budget", "code", { name: "meals", description: "Plan meals", body: "1. Ask about diet." });
    expect(q).toContain("coding agent");
    expect(q).toContain("1. Ask about diet.");
    expect(q).toContain("What the user wants changed: add a budget");
  });

  it("parses a plain SKILL.md", () => {
    const s = parseWrittenSkill('---\nname: meal-plan\ndescription: "Plan a week of meals."\n---\n\n1. Ask about diet and budget.\n2. Plan seven days.');
    expect(s).toEqual({ name: "meal-plan", description: "Plan a week of meals.", body: "1. Ask about diet and budget.\n2. Plan seven days." });
  });

  it("forgives fences, thinking and a preamble", () => {
    const out = "<think>hmm</think>Here is your skill:\n```markdown\n---\nname: Release Notes\ndescription: Write release notes\n---\n1. Read the commits since the last tag and group them.\n```";
    const s = parseWrittenSkill(out);
    expect(s?.name).toBe("release-notes");
    expect(s?.body).toBe("1. Read the commits since the last tag and group them.");
  });

  it("names and describes a reply without front matter from the request", () => {
    const s = parseWrittenSkill("1. Ask about diet and budget.\n2. Plan seven days.", "new-skill", "Plan a week of meals for my diet");
    expect(s?.name).toBe("plan-week-meals-diet");
    expect(s?.description).toBe("Plan a week of meals for my diet.");
  });

  it("falls back to a name, and rejects an empty reply", () => {
    expect(parseWrittenSkill("1. Do the first thing carefully.\n2. Then the next.", "mine")?.name).toBe("mine");
    expect(parseWrittenSkill("ok")).toBeNull();
  });
});
