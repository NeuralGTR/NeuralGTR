import { describe, expect, it } from "vitest";

import { checkpointBlock, checkpointPrompt, cleanCheckpoint, formatCheckpoint, parseCheckpoint } from "./checkpoint";

describe("parseCheckpoint", () => {
  // The shapes models actually write: our headings, bold labels, plain labels, numbered, other names.
  it.each([
    ["markdown headings", "## Objective\n- Plan a trip to Lisbon\n\n## Requirements\n- Budget $2,000\n- No car"],
    ["bold labels", "**Objective:** Plan a trip to Lisbon\n**Requirements:**\n* Budget $2,000\n* No car"],
    ["plain labels", "Objective: Plan a trip to Lisbon\nRequirements:\n- Budget $2,000\n- No car"],
    ["numbered with other names", "1. Goal\nPlan a trip to Lisbon\n2. Constraints\n- Budget $2,000\n- No car"],
    ["bulleted bold labels", "- **Goal:** Plan a trip to Lisbon\n- **Preferences:** Budget $2,000\n- No car"],
    ["wrapped in think and a fence", "<think>let me see</think>\n```markdown\n## Objective\nPlan a trip to Lisbon\n## Requirements\n- Budget $2,000\n- No car\n```"],
  ])("reads %s", (_name, text) => {
    expect(parseCheckpoint(text)).toEqual({ objective: ["Plan a trip to Lisbon"], requirements: ["Budget $2,000", "No car"] });
  });

  it("is null for free-form notes and a single section", () => {
    expect(parseCheckpoint("- Trip to Lisbon, 5 nights.\n- Budget $2,000.")).toBeNull();
    expect(parseCheckpoint("Objective: plan a trip")).toBeNull();
    // A sentence that happens to start with a section's name is text, not a heading.
    expect(parseCheckpoint("Done with the hotel part.\nNext we look at trains.")).toBeNull();
  });

  it("drops empty placeholders, duplicates and too many files", () => {
    const files = Array.from({ length: 20 }, (_, i) => `- src/f${i}.ts`).join("\n");
    const c = parseCheckpoint(`## Objective\n- Fix the build\n- Fix the build\n## Decisions\nNone\n## Files and sources\n${files}`)!;
    expect(c.objective).toEqual(["Fix the build"]);
    expect(c.decisions).toBeUndefined();
    expect(c.sources).toHaveLength(15);
  });
});

describe("cleanCheckpoint", () => {
  it("writes a parsed reply in the one form", () => {
    expect(cleanCheckpoint("**Goal:** Ship v2\nNext steps: run the tests\nDone: wrote the parser")).toBe(
      "## Objective\n- Ship v2\n\n## Done\n- wrote the parser\n\n## Open\n- run the tests",
    );
  });

  it("keeps free-form text as the summary and is null for nothing", () => {
    expect(cleanCheckpoint("<think>x</think>Summary: The user is planning a trip.")).toBe("The user is planning a trip.");
    expect(cleanCheckpoint("")).toBeNull();
    expect(cleanCheckpoint("<think>only thinking</think>")).toBeNull();
    expect(cleanCheckpoint(null)).toBeNull();
  });
});

describe("checkpointPrompt", () => {
  it("asks for every section, and to update an earlier checkpoint rather than restart", () => {
    const first = checkpointPrompt("", "User: hi", "chat");
    for (const title of ["Objective", "Requirements", "Decisions", "Files and sources", "Done", "Open"]) expect(first).toContain(`## ${title}`);
    expect(first).not.toContain("Checkpoint so far");
    const later = checkpointPrompt("## Objective\n- A", "User: more", "code");
    expect(later).toContain("Checkpoint so far:\n## Objective\n- A");
    expect(later).toContain("Don't start over");
    expect(later).toContain("at most 15 files");
  });

  it("round-trips: what the prompt asks for is what the parser reads", () => {
    const c = { objective: ["A"], open: ["B"] };
    expect(parseCheckpoint(formatCheckpoint(c))).toEqual(c);
    expect(checkpointBlock(formatCheckpoint(c), "code")).toContain("## Objective");
  });
});
