import { describe, expect, it } from "vitest";

import { cutOutput, keepWhole, readOutput, runOutputTool } from "./tool-output";

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");

describe("long tool results", () => {
  it("leaves results that fit alone", () => {
    expect(cutOutput("short", "x", 100)).toEqual({ text: "short", cut: false });
  });

  it("keeps the head and tail within the limits and names the id", () => {
    const text = lines(10_000);
    const r = cutOutput(text, "abc", 50_000, 2000);
    expect(r.cut).toBe(true);
    expect(r.text.split("\n").length).toBeLessThanOrEqual(2000);
    expect(r.text.length).toBeLessThan(50_000 + 400);
    expect(r.text.startsWith("line 1\n")).toBe(true);
    expect(r.text.endsWith("line 10000")).toBe(true);
    expect(r.text).toContain('read_output with id "abc"');
  });

  it("cuts one huge line by characters", () => {
    const r = cutOutput("x".repeat(100_000), "id", 1000);
    expect(r.cut).toBe(true);
    expect(r.text.length).toBeLessThan(1400);
  });

  it("reads a range with line numbers and says where to read on", () => {
    const out = readOutput(lines(1000), { offset: 10, limit: 2 });
    expect(out).toContain("    10\tline 10\n    11\tline 11");
    expect(out).toContain("read on with offset 12");
    expect(readOutput(lines(3), { offset: 9 })).toMatch(/past the end/);
  });

  it("finds lines by pattern, also when the pattern isn't a valid regex", () => {
    expect(readOutput(lines(100), { pattern: "^line 4\\d$" }).split("\n")).toHaveLength(10);
    expect(readOutput("a (b\nc", { pattern: "(b" })).toContain("a (b");
    expect(readOutput(lines(3), { pattern: "zzz" })).toMatch(/No lines match/);
  });

  it("saves the whole text and reads it back by id", async () => {
    const text = lines(5000);
    const kept = await keepWhole(text, () => "saved-1", 1000);
    expect(kept.outputId).toBe("saved-1");
    const r = await runOutputTool({ id: "saved-1", pattern: "^line 2500$" });
    expect(r).toEqual({ ok: true, output: "  2500\tline 2500" });
    expect(await runOutputTool({ id: "missing" })).toMatchObject({ ok: false });
  });
});
