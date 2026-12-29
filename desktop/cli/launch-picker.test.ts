/** What `ngtr launch` lists and how its keys move (cli/launch-picker.ts). */
import { describe, expect, it } from "vitest";

import { TOOLS, toolOf, type Tool } from "@/lib/models/launch-tools";

import { onScreen, ordered, pickerKey, toolLines, type Entry } from "./launch-picker";
import { textWidth, type Line } from "./tui";

const HERE = ["claude", "vscode"];
const entries = ordered(TOOLS.filter((t) => t.id !== "env").map((t): Entry => ({ tool: t, installed: HERE.includes(t.id), model: "qwen3.5-4b" })));
const text = (lines: Line[]) => lines.map((l) => l.map((s) => s.text).join(""));

describe("the list", () => {
  it("puts the installed tools first and says what each one is", () => {
    expect(entries.slice(0, 3).map((e) => e.tool.id)).toEqual(["claude", "vscode", "codex"]);
    const { lines, at } = toolLines(entries, "status", 1, 120);
    const out = text(lines);
    expect(out[1]).toBe("status");
    expect(out.indexOf("Installed")).toBeLessThan(out.indexOf("Not installed"));
    expect(out[at]).toMatch(/^❯ VS Code +The code editor.*qwen3\.5-4b$/);
    // Every tool has words of its own, not the ones for a tool nobody described.
    expect(out.join("\n")).not.toContain("Another tool");
  });

  it("says under the list what Enter runs, or how to get a missing tool", () => {
    const under = (id: string) => text(toolLines(entries, "", entries.findIndex((e) => e.tool.id === id), 120).lines).at(-2);
    expect(under("claude")).toBe("Runs ngtr launch claude");
    expect(under("codex")).toBe(`Get it: ${(toolOf("codex") as Tool).install}`);
  });

  it("prints each tool's id for the command, and how to get each missing one", () => {
    const out = text(toolLines(entries, "", null, 200).lines).join("\n");
    expect(out).toMatch(/\n {2}claude +Claude Code/);
    for (const e of entries.filter((x) => !x.installed)) expect(out).toContain(`Get it: ${e.tool.install}`);
  });

  it("fits a narrow, short terminal with the selected tool and its details in view", () => {
    entries.forEach((e, i) => {
      const { lines, at } = toolLines(entries, "x".repeat(200), i, 40);
      expect(Math.max(...text(lines).map(textWidth))).toBeLessThanOrEqual(40);
      const shown = text(onScreen(lines, at, 10));
      expect(shown).toHaveLength(10);
      expect(shown.some((l) => l.startsWith(`❯ ${e.tool.name}`)), e.tool.id).toBe(true);
      expect(shown.at(-2)).toMatch(/^(Runs|Get it)/);
    });
  });
});

describe("the keys", () => {
  it.each([
    [{ name: "down" }, 13, 0],
    [{ name: "up" }, 0, 13],
    [{ name: "end" }, 0, 13],
    [{ name: "return" }, 3, "take"],
    [{ name: "escape" }, 3, "leave"],
    [{ name: "c", ctrl: true }, 3, "leave"],
    [{ name: "c" }, 3, null],
  ] as const)("%o from %i gives %s", (key, from, want) => expect(pickerKey(key, from, 14)).toBe(want));
});
