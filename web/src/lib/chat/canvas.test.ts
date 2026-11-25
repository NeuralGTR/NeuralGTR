import { describe, expect, it } from "vitest";

import type { Canvas } from "@/types/chat";

import { MAX_VERSIONS, applyEdit, canvasExtension, canvasTitle, editPrompt, extractEdit, undo, withVersion } from "./canvas";

const canvas = (content: string, language = "markdown"): Canvas => ({ title: "t", language, content, versions: [], open: true });

describe("canvas", () => {
  it("asks for the whole document, or only a marked selection", () => {
    const whole = editPrompt(canvas("Hello world."), "Make it formal");
    expect(whole).toContain("```markdown\nHello world.\n```");
    expect(whole).toContain("complete revised document");
    const part = editPrompt(canvas("one two three", "python"), "caps", { start: 4, end: 7 });
    expect(part).toContain("Before the selection:\n```python\none \n```");
    expect(part).toContain("The selected text:\n```python\ntwo\n```");
    expect(part).toContain("After the selection:\n```python\n three\n```");
    expect(part).toContain("python code");
  });

  it("uses a longer fence when the content has code fences", () => {
    expect(editPrompt(canvas("```js\nx\n```"), "x")).toContain("````markdown\n```js");
  });

  it("extracts the edit from a code block, a streaming block, or plain text", () => {
    expect(extractEdit("Sure:\n```python\nprint(1)\n```\nDone.")).toBe("print(1)");
    expect(extractEdit("```\npartial line\nmore")).toBe("partial line\nmore");
    expect(extractEdit("  just text  ")).toBe("just text");
    // A nested fence inside a longer outer fence stays in the edit.
    expect(extractEdit("````md\n```js\nx\n```\n````")).toBe("```js\nx\n```");
  });

  it("replaces a selection and keeps versions for undo", () => {
    expect(applyEdit("one two three", { start: 4, end: 7 }, "TWO")).toBe("one TWO three");
    // The model echoed the whole document: only the changed middle is used.
    expect(applyEdit("Intro. Old end.", { start: 7, end: 15 }, "Intro. New end.")).toBe("Intro. New end.");
    expect(applyEdit("a\nold\nz", { start: 2, end: 5 }, "a\nNEW\nz")).toBe("a\nNEW\nz");
    const c1 = withVersion(canvas("a"), "b");
    expect(c1).toMatchObject({ content: "b", versions: ["a"] });
    expect(withVersion(c1, "b")).toBe(c1);
    expect(undo(c1)).toMatchObject({ content: "a", versions: [] });
    let c = canvas("0");
    for (let i = 1; i <= MAX_VERSIONS + 5; i++) c = withVersion(c, String(i));
    expect(c.versions).toHaveLength(MAX_VERSIONS);
  });

  it("names and saves canvases sensibly", () => {
    expect(canvasTitle("# My plan\n\ntext", "markdown")).toBe("My plan");
    expect(canvasTitle("", "python")).toBe("python code");
    expect(canvasExtension("python")).toBe("py");
    expect(canvasExtension("Weird Lang!")).toBe("txt");
  });
});
