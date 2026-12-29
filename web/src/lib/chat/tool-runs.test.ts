import { describe, expect, it } from "vitest";

import type { ChatMessage, CodeRun } from "@/types/chat";

import { chatEntries, sameTurn, toolRunsState, turnReplies, toolRunsSummary, type ToolRunMessage } from "./tool-runs";

// Messages shaped as use-chat.ts writes them: an assistant turn with toolCalls, then one user-role message per run.
const user = (id: string, content = "hi"): ChatMessage => ({ id, role: "user", content });
const reply = (id: string, content: string): ChatMessage => ({ id, role: "assistant", content });
const calls = (id: string): ChatMessage => ({ id, role: "assistant", content: "", toolCalls: [{ id: `c-${id}`, name: "web_search", arguments: "{}" }] });
const run = (id: string, r: Partial<CodeRun> = {}): ToolRunMessage => ({
  id,
  role: "user",
  content: "",
  codeRun: { code: "Searched: weather", output: "…", ok: true, tool: "web_search", ...r },
});
const shape = (entries: ReturnType<typeof chatEntries>) => entries.map((e) => (e.kind === "tools" ? `[${e.runs.map((r) => r.id).join(",")}]` : e.message.id));

describe("chat tool runs", () => {
  it("folds a run of calls, and the call-only replies that start and join it, into one row", () => {
    const messages = [user("u"), calls("a1"), run("r1"), calls("a2"), run("r2", { tool: "fetch_url" }), reply("a3", "It's sunny.")];
    expect(shape(chatEntries(messages))).toEqual(["u", "[r1,r2]", "a3"]);
  });

  it("keeps a reply with words or thinking, a made picture and the last message on their own", () => {
    const thinking: ChatMessage = { ...calls("a2"), reasoning: "Check the forecast too." };
    expect(shape(chatEntries([calls("a1"), run("r1"), thinking, run("r2")]))).toEqual(["[r1]", "a2", "[r2]"]);
    const picture = run("p", { tool: "generate_image", media: { kind: "image", id: "f1" } });
    expect(shape(chatEntries([run("r1"), picture, run("r2")]))).toEqual(["[r1]", "p", "[r2]"]);
    // A reply that stopped after its calls keeps its Regenerate button.
    expect(shape(chatEntries([calls("a1"), run("r1"), calls("a2")]))).toEqual(["[r1]", "a2"]);
  });

  it("tells which rows carry on one turn, so words before a search, the search and the answer sit together", () => {
    const before: ChatMessage = { ...calls("a1"), content: "Let me search for that." };
    const e = chatEntries([user("u1"), before, run("r1"), reply("a2", "Here it is."), user("u2"), reply("a3", "Hi.")]);
    expect(shape(e)).toEqual(["u1", "a1", "[r1]", "a2", "u2", "a3"]);
    expect(e.map((x, i) => sameTurn(x, e[i + 1]))).toEqual([false, true, true, false, false, false]);
  });

  it("gathers a turn's replies so its last one can carry the actions for all of them", () => {
    const before: ChatMessage = { ...calls("a1"), content: "Opening it first." };
    const e = chatEntries([user("u1"), before, run("r1"), reply("a2", "Done."), user("u2"), reply("a3", "Hi.")]);
    const ids = (i: number) => turnReplies(e, i).map((m) => m.id);
    expect(ids(1)).toEqual(["a1", "a2"]);
    expect(ids(3)).toEqual(["a1", "a2"]);
    expect(ids(5)).toEqual(["a3"]);
  });

  it("keeps the row's id while more calls join it, so an open row stays open", () => {
    const first = chatEntries([calls("a1"), run("r1"), calls("a2")], "a2");
    const later = chatEntries([calls("a1"), run("r1"), calls("a2"), run("r2"), reply("a3", "")], "a3");
    const id = (es: typeof first) => es.find((e) => e.kind === "tools")?.id;
    expect(id(first)).toBe("r1");
    expect(id(later)).toBe("r1");
  });

  it("says what a run did, or a lone call's own line", () => {
    expect(toolRunsSummary([run("r1", { code: "Recalled: user", tool: "recall" })])).toBe("Recalled: user");
    expect(toolRunsSummary([run("r1", { tool: undefined, code: "print(1)" })])).toBe("Ran Python");
    const many = [run("1"), run("2"), run("3", { tool: "fetch_url" }), run("4", { tool: "fetch_url" }), run("5", { tool: "fetch_url" }), run("6", { tool: "run_terminal" })];
    expect(toolRunsSummary(many)).toBe("Searched the web twice, read 3 pages, used 1 more tool");
    expect(toolRunsSummary([run("1", { tool: "mcp__x" }), run("2", { tool: "notify" })])).toBe("Used 2 tools");
  });

  it("shows the running call instead of the summary, and counts failures", () => {
    const runs = [run("1", { ok: false }), run("2", { tool: undefined, running: true, code: "x" })];
    expect(toolRunsState(runs)).toEqual({ failed: 1, running: "Running Python…" });
    expect(toolRunsState([run("1")])).toEqual({ failed: 0, running: null });
  });
});
