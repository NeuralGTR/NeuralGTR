import { describe, expect, it } from "vitest";

import { inlineMath, latexText, mermaidText } from "./textart";
import { closeStreaming, markdown } from "./tui";

const text = (lines: { text: string }[][]) => lines.map((l) => l.map((s) => s.text).join(""));

describe("Mermaid as text", () => {
  it("draws a flowchart as one row per edge, with labels and edge text", () => {
    expect(mermaidText("graph TD\n  A[Start] --> B{Ok?}\n  B -->|yes| C(Done)\n  B -- no --> A\n  D[Alone]")).toEqual(["Start ─▼ Ok?", "Ok? ─yes─▼ Done", "Ok? ─no─▼ Start", "□ Alone"]);
    expect(mermaidText("flowchart LR\n a & b -.-> c")).toEqual(["a ┄▶ c", "b ┄▶ c"]);
  });

  it("draws a sequence diagram as one row per message", () => {
    expect(mermaidText("sequenceDiagram\n participant A as Alice\n A->>Bob: hi\n Bob-->>A: hello\n Note over A: thinks\n loop Every minute\n end")).toEqual([
      "Alice ──▶ Bob: hi",
      "Bob ┄┄▶ Alice: hello",
      "  [A] thinks",
      "  loop Every minute",
    ]);
  });

  it("gives other kinds back as null, so their source shows", () => expect(mermaidText("pie\n \"a\": 1")).toBeNull());
});

describe("LaTeX as text", () => {
  it.each([
    ["\\alpha + \\beta \\le \\pi", "α + β ≤ π"],
    ["x^2 + y_i", "x² + yᵢ"],
    ["e^{i\\pi} = -1", "e^(iπ) = -1"],
    ["\\frac{a+b}{2}", "(a+b)/2"],
    ["\\sqrt{x^2+1}", "√(x²+1)"],
    ["\\sum_{k=1}^{n} k", "∑ₖ₌₁ⁿ k"],
    ["\\mathbb{R} \\to \\mathbb{N}", "ℝ → ℕ"],
    ["\\text{if } x \\in A", "if x ∈ A"],
    ["\\unknown{x}", "\\unknownx"],
  ])("%s", (src, want) => expect(latexText(src)).toBe(want));

  it("turns $…$ in prose into Unicode and leaves prices alone", () => {
    expect(inlineMath("so $x^2 \\ge 0$ always")).toBe("so x² ≥ 0 always");
    expect(inlineMath("it costs $5 or $10")).toBe("it costs $5 or $10");
    expect(inlineMath("with \\(a_1\\) first")).toBe("with a₁ first");
  });
});

describe("Markdown while it streams", () => {
  it.each([
    ["Done with **bo", "Done with **bo**"],
    ["see `a.t", "see `a.t`"],
    ["text\n``", "text"],
    ["```ts\nconst a = `x", "```ts\nconst a = `x"],
    ["ends with **", "ends with "],
  ])("%j", (src, want) => expect(closeStreaming(src)).toBe(want));

  it("an unclosed bold shows bold, not its stars, and a diagram is drawn only once it is whole", () => {
    expect(text(markdown("Done with **bo", 40, "", { streaming: true }))).toEqual(["Done with bo"]);
    const src = "```mermaid\ngraph LR\nA --> B\n";
    expect(text(markdown(src, 40, "", { streaming: true })).join("\n")).toContain("A --> B");
    expect(text(markdown(`${src}\`\`\``, 40, "")).join("\n")).toContain("A ─▶ B");
  });

  it("draws display math on a panel", () => {
    expect(text(markdown("$$\n\\int_0^1 x\\,dx = \\frac{1}{2}\n$$", 40, "")).join("\n")).toContain("∫₀¹ x dx = 1/2");
  });
});
