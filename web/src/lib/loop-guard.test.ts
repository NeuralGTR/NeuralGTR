import { describe, expect, it } from "vitest";

import { isLooping, stopLoops } from "./loop-guard";

const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n") + "\n";

describe("loop guard", () => {
  it("catches a list that keeps repeating one label", () => {
    const items = [
      "Answering questions: Ask me anything.",
      "Text classification: Classify text into categories.",
      "Data analysis: Analyze data.",
      "Text classification: Use machine learning to classify text.",
      "Text classification: Classify text based on its content.",
    ];
    expect(isLooping(list(items))).toBe(false);
    expect(isLooping(list([...items, "Text classification: Group similar documents."]))).toBe(true);
  });
  it("catches the same line again and again, and a phrase repeating back to back", () => {
    expect(isLooping("Intro.\nThe answer to that is not known to anyone yet.\nOK\nThe answer to that is not known to anyone yet.\n")).toBe(false);
    expect(isLooping("The answer to that is not known to anyone yet.\nThe answer to that is not known to anyone yet.\nThe answer to that is not known to anyone yet.\n")).toBe(true);
    expect(isLooping("Well, " + "and then it went on, ".repeat(5))).toBe(true);
  });
  it("leaves normal structured answers alone", () => {
    const phones = ["iPhone 16", "Pixel 9", "Galaxy S25", "OnePlus 13", "Xperia 1"]
      .map((p) => `- ${p}\n  - Price: $799\n  - Battery: 4,000 mAh\n  - Camera: 48 MP`)
      .join("\n");
    expect(isLooping(phones + "\n")).toBe(false);
    const tables = ["## A", "| x | y |", "| --- | --- |", "| 1 | 2 |"].join("\n");
    expect(isLooping([tables, tables, tables, tables].join("\n\n") + "\n")).toBe(false);
    const code = "```python\n" + "    total = total + value\n".repeat(6) + "```\n";
    expect(isLooping(code)).toBe(false);
    expect(isLooping("-".repeat(80) + "\n" + "=".repeat(80))).toBe(false);
    const sections = ["### Monday", "### Tuesday", "### Wednesday", "### Thursday", "### Friday"]
      .map((d) => `${d}\n- Breakfast: oats\n- Lunch: salad`)
      .join("\n\n");
    expect(isLooping(sections + "\n")).toBe(false);
  });
  it("ends a looping stream as a finished reply and cancels the model call", async () => {
    let cancelled = false;
    const enc = new TextEncoder();
    const lines = ["- Intro: hi\n", ...Array.from({ length: 30 }, (_, i) => `- Text classification: way ${i}\n`)];
    const source = new ReadableStream<Uint8Array>({
      pull(c) {
        const l = lines.shift();
        if (l === undefined) return c.close();
        c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: l } }] })}\n\n`));
      },
      cancel() {
        cancelled = true;
      },
    });
    const out = await new Response(stopLoops(source)).text();
    expect(out).toContain('"finish_reason":"stop"');
    expect(out.trim().endsWith("data: [DONE]")).toBe(true);
    expect(out.match(/Text classification/g)?.length).toBe(4);
    expect(cancelled).toBe(true);
  });
  it("passes a normal stream through unchanged", async () => {
    const body = `data: ${JSON.stringify({ choices: [{ delta: { content: "Hello there.\n" } }] })}\n\ndata: [DONE]\n\n`;
    const source = new Response(body).body!;
    expect(await new Response(stopLoops(source)).text()).toBe(body);
  });
});
