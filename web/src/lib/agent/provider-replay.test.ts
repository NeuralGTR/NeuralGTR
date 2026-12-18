import { afterEach, describe, expect, it, vi } from "vitest";

import { streamCompletion } from "@/lib/chat/api-client";
import { replay, TEST_KEY } from "@/test/provider-replay";

import { CONTINUE_NOTE, runAgent, type AgentItem, type RunOptions } from "./loop";
import { sessionStats } from "./stats";

/**
 * The agent loop against providers' recorded streams (src/test/fixtures/providers): each test runs a whole turn from
 * the provider's bytes through the real adapter, the page's client and the loop, so a change anywhere on that path
 * that breaks how a provider's tool calls, reasoning, usage or failures reach a Code session fails here.
 */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

type Tool = Extract<AgentItem, { kind: "tool" }>;
type Reply = Extract<AgentItem, { kind: "assistant" }>;
const tools = (items: AgentItem[]) => items.filter((x): x is Tool => x.kind === "tool");
const replies = (items: AgentItem[]) => items.filter((x): x is Reply => x.kind === "assistant");

function turn(over: Partial<RunOptions> = {}) {
  const ran: { name: string; args: Record<string, unknown> }[] = [];
  const opts: RunOptions = {
    items: [{ kind: "user", id: "u", text: "look at the code", at: 0 }],
    system: "sys",
    model: "test-model",
    mode: () => "auto-edit",
    contextTokens: 32_000,
    needsApproval: () => false,
    approve: async () => "once",
    exec: async (name, args) => (ran.push({ name, args }), { output: `contents of ${String(args.path ?? args.pattern)}` }),
    onTodos: () => undefined,
    complete: streamCompletion,
    update: () => undefined,
    signal: new AbortController().signal,
    ...over,
  };
  return { ran, run: () => runAgent(opts) };
}

describe("a Code turn against recorded provider streams", () => {
  it("OpenAI: a tool call in pieces runs once with whole arguments, its result goes back by id, usage and cache are kept", async () => {
    const r = replay("openai-tool-call", "openai");
    const t = turn();
    const out = await t.run();
    expect(out.end).toBe("done");
    expect(t.ran).toEqual([{ name: "read_file", args: { path: "src/a.ts" } }]);
    expect(replies(out.items).at(-1)?.text).toBe("src/a.ts exports one function, `add`.");
    expect(sessionStats(out.items).usage).toEqual({ input: 812 + 870, output: 30, cached: 768 });
    // The provider got our key, the tools, and the call's result answered by the call's own id.
    expect(r.requests[0].headers.authorization).toBe(`Bearer ${TEST_KEY}`);
    expect((r.requests[0].body.tools as { function: { name: string } }[]).map((x) => x.function.name)).toContain("read_file");
    const second = r.requests[1].body.messages as { role: string; tool_call_id?: string; tool_calls?: { id: string }[]; content: unknown }[];
    expect(second.find((m) => m.role === "assistant" && m.tool_calls)?.tool_calls?.[0].id).toBe("call_r1");
    expect(second.find((m) => m.role === "tool")).toMatchObject({ tool_call_id: "call_r1", content: expect.stringContaining("contents of src/a.ts") });
    expect(r.left()).toEqual([]);
  });

  it("Anthropic: tool_use input deltas become one call, thinking becomes the reply's reasoning, and the result goes back as tool_result", async () => {
    const r = replay("anthropic-tool-use", "anthropic");
    const out = await turn().run();
    expect(out.end).toBe("done");
    expect(tools(out.items)).toMatchObject([{ name: "grep", args: { pattern: "TODO" }, status: "done", callId: "toolu_r1" }]);
    const [first, last] = replies(out.items);
    expect(first.text).toBe("Let me search for it.");
    expect(last).toMatchObject({ text: "There is one TODO, in b.ts.", reasoning: "One TODO, in b.ts." });
    // Cache reads count inside the input, as OpenAI reports them.
    expect(first.usage).toEqual({ input: 120 + 512, output: 38, cached: 512 });
    expect(r.requests[0].headers.authorization ?? r.requests[0].headers["x-api-key"]).toMatch(new RegExp(`(Bearer )?${TEST_KEY}$`));
    expect(r.requests[0].url).toMatch(/\/messages$/);
    const sent = JSON.stringify(r.requests[1].body.messages);
    expect(sent).toContain('"type":"tool_use","id":"toolu_r1"');
    expect(sent).toContain('"type":"tool_result","tool_use_id":"toolu_r1"');
  });

  it("OpenRouter: its reasoning field reaches the reply as reasoning, not as text", async () => {
    replay("openrouter-reasoning", "openrouter");
    const out = await turn().run();
    expect(replies(out.items)).toMatchObject([{ text: "4", reasoning: "Two plus two is four." }]);
  });

  it("llama-server: two calls in one step, their pieces interleaved, both run in order and both results go back", async () => {
    const r = replay("llama-parallel-calls", "custom");
    const t = turn();
    const out = await t.run();
    expect(t.ran.map((x) => x.args.path)).toEqual(["a.ts", "b.ts"]);
    expect(replies(out.items)[0].reasoning).toBe("Read both files.");
    const sent = r.requests[1].body.messages as { role: string; tool_call_id?: string }[];
    expect(sent.filter((m) => m.role === "tool").map((m) => m.tool_call_id)).toEqual(["a1", "a2"]);
  });

  it.each([1, 3, 64, 100_000])("reads the same turn whatever size the network's pieces are (%i bytes)", async (pieceSize) => {
    replay("anthropic-tool-use", "anthropic", { pieceSize });
    const out = await turn().run();
    expect(replies(out.items).map((x) => x.text)).toEqual(["Let me search for it.", "There is one TODO, in b.ts."]);
  });
});

describe("a Code turn against OpenAI's Responses API (NEURALGTR_OPENAI_RESPONSES)", () => {
  type Input = { type?: string; role?: string; call_id?: string; encrypted_content?: string; output?: string }[];

  it("reasoning summaries, a tool call in pieces and usage come through; the next round sends the call, its output and the kept reasoning", async () => {
    const r = replay("openai-responses-tool-call", "openai");
    vi.stubEnv("NEURALGTR_OPENAI_RESPONSES", "1");
    const t = turn();
    const out = await t.run();
    expect(out.end).toBe("done");
    expect(t.ran).toEqual([{ name: "read_file", args: { path: "src/a.ts" } }]);
    const [first, last] = replies(out.items);
    expect(first.reasoning).toBe("I should read the file.\n\nThen answer.");
    expect(last.text).toBe("src/a.ts exports one function, `add`.");
    expect(sessionStats(out.items).usage).toEqual({ input: 812 + 870, output: 30, cached: 768 });
    expect(r.requests.map((x) => x.url)).toEqual(["https://provider.test/v1/responses", "https://provider.test/v1/responses"]);
    expect(r.requests[0].headers.authorization).toBe(`Bearer ${TEST_KEY}`);
    // Stateless, the system prompt as instructions, tools in the Responses shape.
    expect(r.requests[0].body).toMatchObject({ store: false, stream: true, instructions: expect.stringContaining("sys"), model: "test-model" });
    expect((r.requests[0].body.tools as { type: string; name: string }[]).find((x) => x.name === "read_file")).toMatchObject({ type: "function", strict: false });
    // The second round: the encrypted reasoning right before the call it led to, then the call's output by its id.
    const input = r.requests[1].body.input as Input;
    const at = input.findIndex((i) => i.type === "function_call");
    expect(input[at - 1]).toMatchObject({ type: "reasoning", encrypted_content: "gAAAA-test-encrypted-reasoning" });
    expect(input[at]).toMatchObject({ call_id: "call_r1" });
    expect(input.find((i) => i.type === "function_call_output")).toMatchObject({ call_id: "call_r1", output: expect.stringContaining("contents of src/a.ts") });
    expect(r.left()).toEqual([]);
  });

  it("cut off mid-text: keeps what came and asks the model to go on, as with Chat Completions", async () => {
    replay("openai-responses-cut-text", "openai");
    vi.stubEnv("NEURALGTR_OPENAI_RESPONSES", "1");
    const out = await turn().run();
    expect(out.end).toBe("done");
    expect(replies(out.items).map((x) => x.text)).toEqual(["Plan:\n1. Read the config.\n2. Fix it."]);
  });

  it("a response that fails mid-stream ends the turn with the provider's words, and isn't sent again", async () => {
    const r = replay("openai-responses-failed", "openai");
    vi.stubEnv("NEURALGTR_OPENAI_RESPONSES", "1");
    const out = await turn().run();
    expect(out.end).toBe("error");
    expect(out.items.at(-1)).toMatchObject({ kind: "error", text: expect.stringContaining("The server had an error") });
    expect(r.requests).toHaveLength(1);
  });

  it("a rejected API key is said at once in words", async () => {
    const r = replay("openai-responses-bad-key", "openai");
    vi.stubEnv("NEURALGTR_OPENAI_RESPONSES", "1");
    const out = await turn().run();
    expect(out.items.at(-1)).toMatchObject({ kind: "error", text: expect.stringContaining("Test provider didn't accept the API key") });
    expect(r.requests).toHaveLength(1);
  });

  it("other providers keep Chat Completions with the setting on", async () => {
    const r = replay("openrouter-reasoning", "openrouter");
    vi.stubEnv("NEURALGTR_OPENAI_RESPONSES", "1");
    await turn().run();
    expect(r.requests[0].url).toMatch(/\/chat\/completions$/);
  });
});

describe("a Code turn when the stream breaks", () => {
  // Every provider kind the same way: Anthropic's adapter used to turn the broken stream into an error event, which
  // ended the turn instead of continuing it.
  it.each([
    ["openai-cut-text", "openai"],
    ["anthropic-cut-text", "anthropic"],
  ] as const)("cut off mid-text (%s): keeps what came, asks the model to go on, and joins the two into one reply", async (fixture, kind) => {
    const r = replay(fixture, kind);
    const out = await turn().run();
    expect(out.end).toBe("done");
    const all = replies(out.items);
    expect(all).toHaveLength(1);
    expect(all[0].text).toBe("Plan:\n1. Read the config.\n2. Fix it.");
    expect(all[0].retries?.[0]).toMatch(/connection dropped mid-reply.*asked it to go on/);
    expect(out.items.some((x) => x.kind === "user" && x.text === CONTINUE_NOTE)).toBe(false);
    // The second request carried the partial reply and the note asking to go on.
    const sent = r.pageBodies[1].messages as { role: string; content: unknown }[];
    expect(sent.at(-2)).toMatchObject({ role: "assistant", content: "Plan:\n1. Read" });
    expect(sent.at(-1)).toMatchObject({ role: "user", content: CONTINUE_NOTE });
  });

  it("cut off while writing a tool call: nothing half-written runs, the step is sent again, the call runs once", async () => {
    replay("openai-cut-tool", "openai");
    const t = turn();
    const out = await t.run();
    expect(out.end).toBe("done");
    expect(t.ran).toEqual([{ name: "read_file", args: { path: "src/a.ts" } }]);
    expect(tools(out.items)).toHaveLength(1);
    expect(replies(out.items)[0].retries?.[0]).toMatch(/Sent it again/);
  });

  it("stopped while the provider is mid-reply: the turn ends stopped with the partial reply kept, not streaming", async () => {
    replay("openai-hang", "openai");
    const stop = new AbortController();
    const t = turn({
      signal: stop.signal,
      update: (items) => {
        if (replies(items).some((x) => x.text === "Working on")) stop.abort();
      },
    });
    const out = await t.run();
    expect(out.end).toBe("stopped");
    expect(replies(out.items)).toMatchObject([{ text: "Working on", streaming: false }]);
  });

  it("a rejected API key is said at once in words, and the provider is asked only once", async () => {
    const r = replay("openai-bad-key", "openai");
    const out = await turn().run();
    expect(out.end).toBe("error");
    expect(out.items.at(-1)).toMatchObject({ kind: "error", text: expect.stringContaining("Test provider didn't accept the API key") });
    expect(r.requests).toHaveLength(1);
  });
});
