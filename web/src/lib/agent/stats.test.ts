import { describe, expect, it } from "vitest";

import { toMessages, type AgentItem } from "./loop";
import { ago, contextParts, sessionStats } from "./stats";

const tool = (name: string, extra: Partial<Extract<AgentItem, { kind: "tool" }>> = {}): AgentItem =>
  ({ kind: "tool", id: Math.random().toString(36), callId: "c", name, args: {}, status: "done", output: "", ...extra }) as AgentItem;

describe("session stats", () => {
  it("counts messages, tools, files and failed commands", () => {
    const s = sessionStats([
      { kind: "user", id: "u", text: "make a site", at: 1000 },
      tool("read_file"),
      tool("write_file", { edit: { path: "index.html", before: "", after: "<p>" } }),
      tool("edit_file", { edit: { path: "index.html", before: "<p>", after: "<b>" } }),
      tool("run_command", { exitCode: 1 }),
      tool("run_command", { status: "denied" }),
      tool("task"),
      { kind: "user", id: "n", text: "save them", at: 2000, auto: "file-nudge" },
      { kind: "error", id: "e", text: "boom" },
    ]);
    expect(s).toMatchObject({ turns: 1, toolCalls: 6, reads: 1, edits: 2, filesChanged: 1, commands: 1, failedCommands: 1, subagents: 1, errors: 1, startedAt: 1000 });
    expect(s.tokens).toBeGreaterThan(0);
  });

  it("says how long ago", () => {
    expect(ago(0, 30_000)).toBe("just now");
    expect(ago(0, 5 * 60_000)).toBe("5 min ago");
    expect(ago(0, 3 * 3600_000)).toBe("3 h ago");
  });
});

describe("attachments in Code", () => {
  it("sends attached files and images with the task", () => {
    const msgs = toMessages(
      [
        {
          kind: "user",
          id: "u",
          text: "fix this",
          at: 0,
          attachments: [
            { id: "a", name: "err.log", size: 3, kind: "text", text: "TypeError", truncated: false },
            { id: "b", name: "shot.png", size: 3, kind: "image", text: "", truncated: false, dataUrl: "data:image/jpeg;base64,xx" },
          ],
        },
      ],
      "sys",
    );
    const content = msgs[1].content as { type: string; text?: string }[];
    expect(content[0].type).toBe("image_url");
    expect(content[1].text).toContain('<attachment name="err.log">');
    expect(content[1].text).toContain("fix this");
  });
});

describe("a tool call being written", () => {
  it("finds the path once it is complete", async () => {
    const { draftPath } = await import("./loop");
    expect(draftPath('{"path": "index.ht')).toBeUndefined();
    expect(draftPath('{"path": "site/index.html", "content": "<!DOC')).toBe("site/index.html");
    expect(draftPath('{"path":"a\\"b.txt"')).toBe('a"b.txt');
  });
});

describe("what fills the context", () => {
  const reply = (extra: object): AgentItem => ({ kind: "assistant", id: Math.random().toString(36), text: "", calls: [], at: 0, ...extra }) as AgentItem;
  it("splits it by what took it, with the instructions from the provider's own count", () => {
    const items: AgentItem[] = [{ kind: "user", id: "u", text: "x".repeat(400), at: 0 }, reply({ text: "y".repeat(40), usage: { input: 5100, output: 10 } }), tool("run_command", { output: "z".repeat(1996) })];
    const parts = Object.fromEntries(contextParts(items).map((p) => [p.part, p.tokens]));
    expect(parts).toEqual({ instructions: 5000, messages: 100, replies: 10, commands: 500 });
    expect(sessionStats(items).tokens).toBe(5610);
  });
  it("drops what a summary replaced", () => {
    const big = tool("read_file", { output: "z".repeat(40_000) });
    const items: AgentItem[] = [{ kind: "user", id: "u", text: "go", at: 0 }, big, { kind: "compaction", id: "c", at: 0, status: "done", text: "Goal: go", steps: 2 }];
    expect(contextParts(items).map((p) => p.part)).toEqual(["summary"]);
    expect(sessionStats(items).tokens).toBeLessThan(1000);
  });
  it("counts the tokens subagents used apart", () => {
    expect(sessionStats([tool("task", { sub: [reply({ usage: { input: 900, output: 100 } })] })]).subagentTokens).toBe(1000);
  });
});
