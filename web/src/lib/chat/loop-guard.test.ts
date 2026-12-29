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
  it("catches near-identical items that only change a number, and bold labels with a dash", () => {
    // gtr-1-9b-ft-chat v6 on Palm Jumeirah restaurants (2026-11-24): the same name and text, only the floor changes.
    const desc = "offers a mix of traditional and modern dishes. The restaurant serves a wide range of dishes, including seafood, grilled meats, and vegetarian options.";
    const item = (i: number, name: string, floor: string, d = desc) =>
      `${i}. **${name}** - This restaurant is located on the ${floor} floor of the Palm Jumeirah Hotel and ${d}`;
    const reply = [
      "Here are some of the best dining options in Palm Jumeirah, Dubai:",
      item(1, "The Palm Jumeirah View Restaurant", "37th", "offers stunning views of the Arabian Gulf."),
      item(2, "Jumeirah Al Qudra Village", "38th", "offers a mix of traditional Arabic and international cuisines."),
      item(3, "The Palm Jumeirah Seafood Bar", "28th", "offers a wide range of seafood dishes."),
      item(4, "The Palm Jumeirah Seafood Bar & Grill", "10th", "offers grilled fish and steamed prawns."),
      item(5, "The Palm Dunes Restaurant", "29th"),
      item(6, "The Palm Jumeirah Seafood Bar & Grill", "29th"),
      item(7, "The Palm Jumeirah Seafood Bar & Grill", "38th"),
      item(8, "The Palm Jumeirah Seafood Bar & Grill", "39th"),
    ];
    const upTo = (n: number) => reply.slice(0, n + 1).join("\n\n") + "\n";
    expect(isLooping(upTo(7))).toBe(false);
    expect(isLooping(upTo(8))).toBe(true);
    // A dash label without bold, four times in one list.
    const dashed = ["Seafood Bar — fish", "Grill House — steaks", "Seafood Bar — prawns", "Seafood Bar — soups", "Seafood Bar — salads"];
    expect(isLooping(list(dashed.slice(0, 4)))).toBe(false);
    expect(isLooping(list(dashed))).toBe(true);
  });
  it("leaves lists of different things alone, even when each item has a number", () => {
    const places = ["Ossiano", "Social by Heinz Beck", "Hakkasan", "Nobu", "Torno Subito", "Seafire"].map(
      (name, i) => `${i + 1}. **${name}** - This restaurant is located on the ${i + 2}th floor and serves its own menu of dishes.`,
    );
    expect(isLooping(places.join("\n\n") + "\n")).toBe(false);
    const steps = Array.from({ length: 6 }, (_, i) => `- **Step ${i + 1}** - do part ${i + 1} of the job`);
    expect(isLooping(steps.join("\n") + "\n")).toBe(false);
    const plan = Array.from({ length: 8 }, (_, i) => `Week ${i + 1}: run ${i + 3} km on Monday, Wednesday and Friday, resting in between.`);
    expect(isLooping(list(plan))).toBe(false);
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
