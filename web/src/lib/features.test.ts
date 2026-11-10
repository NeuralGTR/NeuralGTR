import { describe, expect, it } from "vitest";

import { fitDocuments, messageContent, messageText } from "@/lib/attachments";
import { codeToRun } from "@/lib/code-tool";
import { MEMORY_HINT, memoryBlock, parseMemories } from "@/lib/memory";
import { encodeWav } from "@/lib/wav";
import type { ChatMessage } from "@/types/chat";

describe("code tool", () => {
  it("runs a python block at the end of a reply", () => {
    expect(codeToRun("Let me compute it.\n```python\nprint(17 * 23)\n```")).toBe("print(17 * 23)");
    expect(codeToRun("```py\nx = 2\nx ** 10\n```\n")).toBe("x = 2\nx ** 10");
  });
  it("leaves code in the middle of an answer and code without output alone", () => {
    const answer = "Here is the function:\n```python\ndef f(x):\n    return x\n```\n" + "It returns its input unchanged. ".repeat(10);
    expect(codeToRun(answer)).toBeNull();
    expect(codeToRun("```python\ndef f(x):\n    return x\n```")).toBeNull();
    expect(codeToRun("```js\nconsole.log(1)\n```")).toBeNull();
    expect(codeToRun("No code here.")).toBeNull();
  });
});

describe("memory", () => {
  it("only asks when the user talks about themselves", () => {
    expect(MEMORY_HINT.test("My name is Sam and I work as a nurse")).toBe(true);
    expect(MEMORY_HINT.test("Remember that I prefer metric units")).toBe(true);
    expect(MEMORY_HINT.test("What is the capital of France?")).toBe(false);
  });
  it("parses new facts and skips known ones", () => {
    const out = "- The user's name is Sam.\n- The user works as a nurse.\n* NONE\nsome chatter";
    expect(parseMemories(out, ["The user's name is Sam."])).toEqual(["The user works as a nurse."]);
    expect(parseMemories("NONE", [])).toEqual([]);
  });
  it("builds the system block", () => {
    expect(memoryBlock([])).toBe("");
    expect(memoryBlock([{ id: "1", text: "The user is Sam.", createdAt: 0 }])).toContain("- The user is Sam.");
  });
});

describe("attachments", () => {
  const doc = (id: string, text: string) => ({ id, name: `${id}.txt`, size: text.length, kind: "text" as const, text, truncated: false });

  it("sends images as content parts", () => {
    const m = {
      content: "What is this?",
      attachments: [{ id: "i", name: "a.png", size: 1, kind: "image" as const, text: "", truncated: false, dataUrl: "data:image/jpeg;base64,AA" }],
    };
    expect(messageText(m)).toBe("What is this?");
    expect(messageContent(m)).toEqual([
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,AA" } },
      { type: "text", text: "What is this?" },
    ]);
    expect(messageContent({ content: "hi" })).toBe("hi");
  });

  it("keeps small documents whole and cuts big ones to matching passages", () => {
    const filler = "Unrelated sentence about gardening and tomatoes in the summer. ".repeat(200);
    const big = `${filler}The launch code for the rocket is stored in vault seven under the north tower. ${filler}`;
    const history: ChatMessage[] = [{ id: "m", role: "user", content: "Where is the launch code?", attachments: [doc("a", big)] }];
    expect(fitDocuments(history, "launch code", 1_000_000)).toBe(history);
    const fitted = fitDocuments(history, "Where is the launch code?", 2000)[0].attachments![0];
    expect(fitted.text.length).toBeLessThanOrEqual(2100);
    expect(fitted.text).toContain("vault seven");
  });

  it("gives the model the output of code it ran", () => {
    expect(messageText({ content: "", codeRun: { code: "print(1)", output: "1", ok: true } })).toContain("```\n1\n```");
  });
});

describe("wav", () => {
  it("writes a 16-bit mono PCM header", async () => {
    const blob = encodeWav(new Float32Array([0, 1, -1]), 16000);
    const v = new DataView(await blob.arrayBuffer());
    expect(blob.size).toBe(44 + 6);
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getInt16(46, true)).toBe(0x7fff);
    expect(v.getInt16(48, true)).toBe(-0x8000);
  });
});
