import { describe, expect, it } from "vitest";

import { instructionNote, settleInstructions, type InstructionSources } from "./instruction-updates";

const at = new Date("2026-11-27T14:02:00Z");
const base: InstructionSources = { agents: "# Rules\n\nUse tabs.\nRun npm test.", user: "", skills: [{ name: "deploy", description: "Ship it" }], mcp: ["db"], plugins: "" };

describe("instruction updates", () => {
  it("keeps the prompt as the session started and tells the model once, dated, when something changes", () => {
    const first = settleInstructions(undefined, base, null, at);
    expect(first).toMatchObject({ prompt: base, note: null });

    const changed = { ...base, agents: "# Rules\n\nUse spaces.\nRun npm test." };
    const second = settleInstructions(first.baseline, changed, null, at);
    expect(second.prompt).toBe(base);
    expect(second.note).toContain("Your instructions changed on 2026-11-27 at 14:02 UTC.");
    expect(second.note).toContain("- Use tabs.");
    expect(second.note).toContain("+ Use spaces.");

    // Told once: the next turn with the same files says nothing.
    const third = settleInstructions(second.baseline, changed, null, at);
    expect(third).toMatchObject({ prompt: base, note: null });
  });

  it("starts the prompt over from the current instructions after a compaction", () => {
    const first = settleInstructions(undefined, base, null, at);
    const now = { ...base, user: "Be brief." };
    expect(settleInstructions(first.baseline, now, "c1", at)).toMatchObject({ prompt: now, note: null, baseline: { compaction: "c1" } });
  });

  it("says what changed for each kind of instruction", () => {
    const cases: [Partial<InstructionSources>, string[]][] = [
      [{ agents: "" }, ["The project's AGENTS.md was removed: its instructions no longer apply."]],
      [{ user: "Write tests first." }, ["The user's own instructions for every project is new. Follow it from now on:", "<user_instructions>\nWrite tests first.\n</user_instructions>"]],
      [{ skills: [{ name: "deploy", description: "Ship to prod" }, { name: "review", description: "" }] }, ["Described differently now:\n- deploy: Ship to prod", "New:\n- review: (no description)"]],
      [{ skills: [] }, ["Gone (don't load them): deploy"]],
      [{ mcp: ["db", "issues"] }, ["connected now: db, issues", "New: issues"]],
      [{ mcp: [] }, ["none are connected now", "Gone: db; their tools aren't offered any more."]],
      [{ plugins: "Always answer in French." }, ["What plugins add to your instructions is new."]],
    ];
    for (const [change, parts] of cases) {
      const note = instructionNote(base, { ...base, ...change }, at);
      for (const p of parts) expect(note).toContain(p);
    }
    expect(instructionNote(base, { ...base, agents: `${base.agents}\n` }, at)).toBeNull();
  });

  it("sends a long rewrite as the whole new text instead of a diff", () => {
    const long = Array.from({ length: 400 }, (_, i) => `Rule ${i}: do the thing number ${i} carefully.`).join("\n");
    const note = instructionNote(base, { ...base, agents: long }, at)!;
    expect(note).toContain("The project's AGENTS.md changed. It now reads:\n<project_instructions>\nRule 0:");
  });
});
