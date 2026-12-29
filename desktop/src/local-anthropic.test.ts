import { describe, expect, it } from "vitest";

import { MessageStream, chatRequest, countFrom, errorFrom, messageFrom } from "./local-anthropic";

const user = (content: unknown) => ({ model: "m", max_tokens: 10, messages: [{ role: "user", content }] });

describe("an Anthropic-style request as a chat completion request", () => {
  it.each<[string, unknown, object]>([
    ["text, with the system prompt first", { ...user("Hi"), system: "Be brief." }, { messages: [{ role: "system", content: "Be brief." }, { role: "user", content: "Hi" }] }],
    ["system blocks joined", { ...user("Hi"), system: [{ type: "text", text: "A" }, { type: "text", text: "B", cache_control: { type: "ephemeral" } }] }, { messages: [{ role: "system", content: "A\n\nB" }, { role: "user", content: "Hi" }] }],
    [
      "an image, as a data URL beside the text",
      user([{ type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }, { type: "text", text: "What is it?" }]),
      { messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }, { type: "text", text: "What is it?" }] }] },
    ],
    [
      "a tool call and its result, an error marked",
      {
        model: "m",
        messages: [
          { role: "assistant", content: [{ type: "thinking", thinking: "hm", signature: "s" }, { type: "text", text: "Looking." }, { type: "tool_use", id: "t1", name: "search", input: { q: "x" } }] },
          { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "none" }], is_error: true }, { type: "text", text: "Go on" }] },
        ],
      },
      {
        messages: [
          { role: "assistant", content: "Looking.", tool_calls: [{ id: "t1", type: "function", function: { name: "search", arguments: '{"q":"x"}' } }] },
          { role: "tool", tool_call_id: "t1", content: "Error: none" },
          { role: "user", content: "Go on" },
        ],
      },
    ],
    [
      "tools and a forced one; a server tool without a schema left out",
      { ...user("Hi"), tools: [{ name: "search", description: "Search", input_schema: { type: "object" } }, { type: "web_search_20250305", name: "web_search" }], tool_choice: { type: "tool", name: "search" } },
      { tools: [{ type: "function", function: { name: "search", description: "Search", parameters: { type: "object" } } }], tool_choice: { type: "function", function: { name: "search" } } },
    ],
    ["sampling settings under their OpenAI names", { ...user("Hi"), temperature: 0.2, top_k: 5, stop_sequences: ["END"], metadata: { user_id: "u" } }, { max_tokens: 10, temperature: 0.2, top_k: 5, stop: ["END"] }],
    ["a stream that reports its usage", { ...user("Hi"), stream: true }, { stream: true, stream_options: { include_usage: true } }],
  ])("%s", (_name, body, want) => {
    const out = chatRequest(body);
    expect(out).toMatchObject(want);
    expect(out).not.toHaveProperty("metadata");
  });

  it("asks for one token only when counting", () => {
    expect(chatRequest({ ...user("Hi"), max_tokens: 500, stream: true }, true)).toMatchObject({ max_tokens: 1, stream: false });
  });

  it("asks for no tool choice when there are no tools", () => {
    expect(chatRequest({ ...user("Hi"), tool_choice: { type: "any" } })).not.toHaveProperty("tool_choice");
  });
});

describe("the engine's answer as a message", () => {
  it.each<[string, object, object]>([
    ["text that ended", { choices: [{ message: { content: "Hello" }, finish_reason: "stop" }], usage: { prompt_tokens: 7, completion_tokens: 2 } }, { content: [{ type: "text", text: "Hello" }], stop_reason: "end_turn", usage: { input_tokens: 7, output_tokens: 2 } }],
    ["cut at the length asked", { choices: [{ message: { content: "Hel" }, finish_reason: "length" }] }, { stop_reason: "max_tokens", usage: { input_tokens: 0, output_tokens: 0 } }],
    ["thinking first", { choices: [{ message: { reasoning_content: "Let me see.", content: "4" }, finish_reason: "stop" }] }, { content: [{ type: "thinking", thinking: "Let me see.", signature: "" }, { type: "text", text: "4" }] }],
    [
      "a tool call with arguments that aren't JSON",
      { choices: [{ message: { content: null, tool_calls: [{ id: "c", type: "function", function: { name: "f", arguments: "{oops" } }] }, finish_reason: "stop" }] },
      { content: [{ type: "tool_use", id: "c", name: "f", input: {} }], stop_reason: "tool_use" },
    ],
  ])("%s", (_name, completion, want) => expect(messageFrom(completion, "m")).toMatchObject({ type: "message", role: "assistant", model: "m", stop_sequence: null, ...want }));

  it("counts the prompt from the usage", () => expect(countFrom({ usage: { prompt_tokens: 12 } })).toEqual({ input_tokens: 12 }));

  it.each<[number, string, object]>([
    [422, '{"error":{"message":"bad"}}', { type: "invalid_request_error", message: "bad" }],
    [500, '{"detail":"crashed"}', { type: "api_error", message: "crashed" }],
    [404, "Not Found", { type: "not_found_error", message: "Not Found" }],
    [502, "", { type: "api_error", message: "HTTP 502" }],
  ])("passes the engine's %i error on", (status, text, want) => expect(errorFrom(status, text)).toEqual({ type: "error", error: want }));
});

describe("the engine's stream as Messages events", () => {
  const sse = (...chunks: object[]) => chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  const events = (text: string) =>
    text
      .split("\n\n")
      .filter(Boolean)
      .map((e) => JSON.parse(/^data: (.+)$/m.exec(e)![1]) as Record<string, unknown>);

  it("opens a block for thinking, text and each tool call in turn, and ends with the usage", () => {
    const s = new MessageStream("m");
    const text = sse(
      { choices: [{ delta: { reasoning: "Hm" } }] },
      { choices: [{ delta: { content: "Hi" } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "a", function: { name: "f", arguments: '{"x"' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ":1}" } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 1, id: "b", function: { name: "g", arguments: "{}" } }] }, finish_reason: "stop" }] },
      { choices: [], usage: { prompt_tokens: 9, completion_tokens: 4 } },
    );
    // Fed a byte at a time: lines cut anywhere still come out whole.
    const out = [...text].map((c) => s.push(c)).join("") + s.end();
    const got = events(out).map((e) => [e.type, (e.content_block as { type?: string })?.type ?? (e.delta as { type?: string })?.type ?? null, e.index ?? null]);
    expect(got).toEqual([
      ["message_start", null, null],
      ["content_block_start", "thinking", 0],
      ["content_block_delta", "thinking_delta", 0],
      ["content_block_stop", null, 0],
      ["content_block_start", "text", 1],
      ["content_block_delta", "text_delta", 1],
      ["content_block_stop", null, 1],
      ["content_block_start", "tool_use", 2],
      ["content_block_delta", "input_json_delta", 2],
      ["content_block_delta", "input_json_delta", 2],
      ["content_block_stop", null, 2],
      ["content_block_start", "tool_use", 3],
      ["content_block_delta", "input_json_delta", 3],
      ["content_block_stop", null, 3],
      ["message_delta", null, null],
      ["message_stop", null, null],
    ]);
    expect(events(out).at(-2)).toEqual({ type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { input_tokens: 9, output_tokens: 4 } });
  });

  it("still starts and ends a message when the engine sent nothing, and ends it once", () => {
    const s = new MessageStream("m");
    const out = s.end();
    expect(events(out).map((e) => e.type)).toEqual(["message_start", "message_delta", "message_stop"]);
    expect(s.end()).toBe("");
  });
});
