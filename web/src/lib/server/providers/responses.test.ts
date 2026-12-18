import { afterEach, describe, expect, it, vi } from "vitest";

import type { ResolvedConnection } from "@/lib/models/providers";

import { openaiChat } from "./openai";
import { responsesPayload, toChatCompletion } from "./responses";
import type { ChatBody } from "./shared";

/** OpenAI's Responses API behind our Chat Completions route (docs/product/providers.md#openai-responses-api). */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const image = "data:image/png;base64,iVBORw0KGgo=";
const conversation: ChatBody = {
  messages: [
    { role: "system", content: "Be brief." },
    { role: "user", content: [{ type: "text", text: "What is this?" }, { type: "image_url", image_url: { url: image } }] },
    { role: "assistant", content: "Let me look.", tool_calls: [{ id: "call_1", type: "function", function: { name: "lookup", arguments: '{"q":"x"}' } }] },
    { role: "tool", tool_call_id: "call_1", content: "a cat" },
    { role: "system", content: "The user is in a hurry." },
  ],
  tools: [{ type: "function", function: { name: "lookup", description: "Looks up", parameters: { type: "object", properties: { q: { type: "string" } } } } }],
  tool_choice: { type: "function", function: { name: "lookup" } },
  max_tokens: 4,
  temperature: 0.2,
  stop: ["END"],
  response_format: { type: "json_schema", json_schema: { name: "out", schema: { type: "object" }, strict: true } },
  reasoning_effort: "high",
  stream: true,
  provider_options: { service_tier: "flex" },
};

describe("Responses requests", () => {
  it("maps the conversation, tools, limits and formats, and keeps nothing on OpenAI's side", () => {
    expect(responsesPayload("gpt-x", conversation)).toEqual({
      model: "gpt-x",
      store: false,
      stream: true,
      instructions: "Be brief.",
      input: [
        { role: "user", content: [{ type: "input_text", text: "What is this?" }, { type: "input_image", image_url: image, detail: "auto" }] },
        { role: "assistant", content: "Let me look." },
        { type: "function_call", call_id: "call_1", name: "lookup", arguments: '{"q":"x"}' },
        { type: "function_call_output", call_id: "call_1", output: "a cat" },
        // A system message after the conversation started stays where it was.
        { role: "developer", content: "The user is in a hurry." },
      ],
      tools: [{ type: "function", name: "lookup", description: "Looks up", parameters: { type: "object", properties: { q: { type: "string" } } }, strict: false }],
      tool_choice: { type: "function", name: "lookup" },
      text: { format: { type: "json_schema", name: "out", schema: { type: "object" }, strict: true } },
      // Floored at OpenAI's minimum; `stop` has no equivalent and isn't sent.
      max_output_tokens: 16,
      temperature: 0.2,
      reasoning: { effort: "high", summary: "auto" },
      include: ["reasoning.encrypted_content"],
      service_tier: "flex",
    });
  });

  it("asks for reasoning summaries with Think on, and for no reasoning without it", () => {
    const base: ChatBody = { messages: [{ role: "user", content: "hi" }] };
    expect(responsesPayload("m", { ...base, chat_template_kwargs: { enable_thinking: true } }).reasoning).toEqual({ summary: "auto" });
    expect(responsesPayload("m", base)).not.toHaveProperty("reasoning");
  });

  it("sends the ChatGPT plan route no sampling fields and no output limit", () => {
    const out = responsesPayload("m", conversation, { plan: true });
    expect(out).not.toHaveProperty("temperature");
    expect(out).not.toHaveProperty("max_output_tokens");
  });

  it("keeps fields the ChatGPT plan route refuses out, whatever the model's raw options say, and always streams", () => {
    const out = responsesPayload("m", { ...conversation, stream: false, provider_options: { top_p: 0.5, metadata: { a: "b" }, service_tier: "flex" } }, { plan: true });
    expect(out).toMatchObject({ stream: true, service_tier: "flex" });
    for (const k of ["top_p", "metadata", "max_output_tokens", "temperature"]) expect(out).not.toHaveProperty(k);
  });

  it("puts kept reasoning right before the calls it led to", () => {
    const kept = [{ type: "reasoning", id: "rs_1", summary: [], encrypted_content: "enc" }];
    const input = responsesPayload("m", conversation, { reasoningFor: (id) => (id === "call_1" ? kept : []) }).input as { type?: string }[];
    expect(input.map((i) => i.type ?? "message")).toEqual(["message", "message", "reasoning", "function_call", "function_call_output", "message"]);
  });

  it("turns a whole response into a chat completion with its reasoning, calls, finish and usage", () => {
    const out = toChatCompletion(
      {
        id: "resp_1",
        model: "gpt-x",
        status: "incomplete",
        incomplete_details: { reason: "max_output_tokens" },
        output: [
          { type: "reasoning", summary: [{ type: "summary_text", text: "Think." }] },
          { type: "message", role: "assistant", content: [{ type: "output_text", text: "Hel" }, { type: "output_text", text: "lo" }] },
        ],
        usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 4 }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 2 } },
      },
      "gpt-x",
    );
    expect(out.choices[0]).toEqual({ index: 0, message: { role: "assistant", content: "Hello", reasoning_content: "Think." }, finish_reason: "length" });
    expect(out.usage).toEqual({ prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, prompt_tokens_details: { cached_tokens: 4 }, completion_tokens_details: { reasoning_tokens: 2 } });
  });
});

describe("which route a request takes", () => {
  const conn: ResolvedConnection = { id: "c1", kind: "openai", label: "OpenAI", baseUrl: "https://provider.test/v1", models: [], key: "k", headers: {}, where: "device" };
  const body: ChatBody = { messages: [{ role: "user", content: "hi" }], reasoning_effort: "low" };
  const completion = { id: "x", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: "from chat" }, finish_reason: "stop" }] };
  const response = { id: "r", status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "from responses" }] }], usage: { input_tokens: 1, output_tokens: 1 } };

  function provider(answers: [number, unknown][]) {
    vi.stubEnv("NEURALGTR_LOCAL_PROVIDERS", "1");
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      const [status, answer] = answers.shift()!;
      return new Response(typeof answer === "string" ? answer : JSON.stringify(answer), { status });
    });
    return sent;
  }
  const text = async (res: Response) => ((await res.json()) as typeof completion).choices[0].message.content;

  it("keeps Chat Completions while the setting is off", async () => {
    const sent = provider([[200, completion]]);
    expect(await text(await openaiChat(conn, "gpt-x", body, new AbortController().signal))).toBe("from chat");
    expect(sent.map((s) => s.url)).toEqual(["https://provider.test/v1/chat/completions"]);
  });

  it("uses the Responses API for OpenAI with the setting on, and Chat Completions for an endpoint without it", async () => {
    vi.stubEnv("NEURALGTR_OPENAI_RESPONSES", "1");
    let sent = provider([[200, response]]);
    expect(await text(await openaiChat(conn, "gpt-x", body, new AbortController().signal))).toBe("from responses");
    expect(sent.map((s) => s.url)).toEqual(["https://provider.test/v1/responses"]);
    sent = provider([[404, "Not Found"], [200, completion]]);
    expect(await text(await openaiChat(conn, "gpt-x", body, new AbortController().signal))).toBe("from chat");
    expect(sent.map((s) => s.url)).toEqual(["https://provider.test/v1/responses", "https://provider.test/v1/chat/completions"]);
  });

  it("sends a request again without reasoning when the model refuses it, and says a missing model as the provider's answer", async () => {
    vi.stubEnv("NEURALGTR_OPENAI_RESPONSES", "1");
    let sent = provider([[400, { error: { message: "Unsupported parameter: 'reasoning.effort' is not supported with this model." } }], [200, response]]);
    expect(await text(await openaiChat(conn, "gpt-x", body, new AbortController().signal))).toBe("from responses");
    expect(sent[1].body).not.toHaveProperty("reasoning");
    sent = provider([[404, { error: { message: "The model `gpt-nope` does not exist" } }]]);
    const res = await openaiChat(conn, "gpt-nope", body, new AbortController().signal);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toMatch(/OpenAI: The model `gpt-nope` does not exist/);
    expect(sent).toHaveLength(1);
  });

  it("gathers a whole answer from the stream on the plan route, and lets the plan read its own refusals", async () => {
    const { responsesChat } = await import("./responses");
    const events = [
      { type: "response.output_text.delta", delta: "Hel" },
      { type: "response.output_text.delta", delta: "lo" },
      { type: "response.completed", response: { status: "completed", usage: { input_tokens: 3, output_tokens: 2 } } },
    ];
    let sent = provider([[200, events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("")]]);
    const res = await responsesChat(conn, "gpt-x", { messages: [{ role: "user", content: "hi" }] }, new AbortController().signal, { plan: true });
    expect(res).toBeInstanceOf(Response);
    expect(await (res as Response).json()).toMatchObject({ choices: [{ message: { content: "Hello" }, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 2 } });
    expect(sent[0].body.stream).toBe(true);
    sent = provider([[429, { error: { code: "subscription_sharing_usage_limit_exceeded", message: "limit" } }]]);
    const limited = await responsesChat(conn, "gpt-x", { messages: [{ role: "user", content: "hi" }] }, new AbortController().signal, {
      plan: true,
      refusal: (status, body) => (body.includes("usage_limit") ? Response.json({ error: "Manage usage" }, { status }) : null),
    });
    expect(await (limited as Response).json()).toEqual({ error: "Manage usage" });
    expect(sent).toHaveLength(1);
  });

  it("gives up on a 400 it can't fix, after one request", async () => {
    vi.stubEnv("NEURALGTR_OPENAI_RESPONSES", "1");
    const sent = provider([[400, { error: { message: "Invalid 'input[0].content': too long." } }]]);
    const res = await openaiChat(conn, "gpt-x", { messages: [{ role: "user", content: "hi" }] }, new AbortController().signal);
    expect(res.status).toBe(400);
    expect(sent).toHaveLength(1);
  });
});
