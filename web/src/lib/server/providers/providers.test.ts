import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { encodeDeviceConnections, normalizeConnection, PROVIDERS_HEADER } from "@/lib/models/providers";

import { all, resetDatabaseForTests } from "../accounts/db";
import { resetRateLimitsForTests } from "../accounts/http";
import { createUser, type UserRow } from "../accounts/store";
import { resetKeyForTests } from "../sharing/crypto";
import { resetSyncKeysForTests } from "../sync/store";

import { anthropicParams, streamChunks, toAnthropicMessages, toChatCompletion } from "./anthropic";
import { requestConnections } from "./context";
import { checkEndpoint, EndpointError } from "./endpoint";
import { ExtrasCollector } from "./kept-reasoning";
import { isGeminiChatModel, isHostedChatModel, openaiPayload, readReply } from "./openai";
import { mergeOptions, providerError } from "./shared";
import { accountConnections, deleteConnection, listConnections, saveConnection } from "./store";

describe("OpenAI-compatible payloads", () => {
  const body = {
    messages: [{ role: "user", content: "hi" }],
    stream: false,
    stream_options: { include_usage: true },
    max_tokens: 100,
    temperature: 0.5,
    top_k: 40,
    chat_template_kwargs: { enable_thinking: true },
    provider_options: { service_tier: "flex", temperature: null },
  };
  it("sends OpenAI only standard fields, with its token field name and the user's raw options", async () => {
    expect(openaiPayload({ kind: "openai" }, "gpt-x", body)).toEqual({
      messages: body.messages,
      stream: false,
      model: "gpt-x",
      max_completion_tokens: 100,
      service_tier: "flex",
      prompt_cache_key: expect.stringMatching(/^[0-9a-f]{32}$/),
    });
  });
  it("gives OpenAI one prompt cache key per conversation, whatever comes after the first message", async () => {
    const key = (b: typeof body) => openaiPayload({ kind: "openai" }, "gpt-x", b).prompt_cache_key;
    const later = { ...body, messages: [{ role: "system", content: "Time: 12:01" }, ...body.messages, { role: "assistant", content: "hello" }, { role: "user", content: "more" }] };
    expect(key(later)).toBe(key(body));
    expect(key({ ...body, messages: [{ role: "user", content: "another chat" }] })).not.toBe(key(body));
    expect(openaiPayload({ kind: "deepseek" }, "deepseek-chat", body)).not.toHaveProperty("prompt_cache_key");
  });
  it("asks OpenRouter to cache Claude's prompt, and only Claude's", async () => {
    for (const id of ["anthropic/claude-sonnet-4.5", "~anthropic/claude-sonnet-latest"])
      expect(openaiPayload({ kind: "openrouter" }, id, body).cache_control).toEqual({ type: "ephemeral" });
    expect(openaiPayload({ kind: "openrouter" }, "openai/gpt-5", body)).not.toHaveProperty("cache_control");
    expect(openaiPayload({ kind: "custom" }, "anthropic/claude-sonnet-4.5", { ...body, provider_options: undefined })).not.toHaveProperty("cache_control");
  });
  it("turns reasoning on for OpenRouter and passes everything to custom servers", async () => {
    const or = openaiPayload({ kind: "openrouter" }, "x/y", { ...body, provider_options: undefined });
    expect(or).toMatchObject({ top_k: 40, reasoning: { enabled: true }, max_tokens: 100 });
    expect(openaiPayload({ kind: "openrouter" }, "x/y", { ...body, reasoning_effort: "low" }).reasoning).toEqual({ effort: "low" });
    const custom = openaiPayload({ kind: "custom" }, "local", body);
    expect(custom).toMatchObject({ top_k: 40, chat_template_kwargs: { enable_thinking: true } });
    expect(custom).not.toHaveProperty("provider_options");
  });
  it("sends the stricter APIs only the fields their docs list", async () => {
    const extra = { ...body, seed: 7, parallel_tool_calls: true, frequency_penalty: 0.2, reasoning_effort: "low", provider_options: undefined };
    const ds = openaiPayload({ kind: "deepseek" }, "deepseek-chat", extra);
    expect(ds).toMatchObject({ max_tokens: 100, frequency_penalty: 0.2 });
    expect(ds).not.toHaveProperty("seed");
    expect(ds).not.toHaveProperty("parallel_tool_calls");
    expect(ds).not.toHaveProperty("top_k");
    expect(openaiPayload({ kind: "gemini" }, "gemini-2.5-flash", extra)).toMatchObject({ reasoning_effort: "low", seed: 7 });
    expect(openaiPayload({ kind: "xai" }, "grok-4", extra)).not.toHaveProperty("reasoning_effort");
  });
  it("never sends Mistral stream_options, and gives the open-model hosts their own fields", async () => {
    const extra = { ...body, stream: true, stream_options: { include_usage: true }, seed: 7, parallel_tool_calls: true, top_k: 40, provider_options: undefined };
    const mistral = openaiPayload({ kind: "mistral" }, "mistral-large-latest", extra);
    expect(mistral).not.toHaveProperty("stream_options");
    expect(mistral).not.toHaveProperty("seed");
    expect(mistral).toMatchObject({ stream: true, parallel_tool_calls: true });
    for (const kind of ["groq", "cerebras", "together", "fireworks"] as const) {
      const out = openaiPayload({ kind }, "llama-3.3-70b", extra);
      expect(out).toMatchObject({ stream_options: { include_usage: true }, seed: 7 });
      expect(out).not.toHaveProperty("top_k");
      expect(out).not.toHaveProperty("prompt_cache_key");
    }
  });
  it("keeps the open-model hosts' chat models only", async () => {
    for (const id of ["llama-3.3-70b-versatile", "mistral-large-latest", "codestral-latest", "accounts/fireworks/models/qwen3-235b-a22b", "openai/gpt-oss-120b"])
      expect(isHostedChatModel(id)).toBe(true);
    for (const id of ["whisper-large-v3", "mistral-embed", "mistral-ocr-latest", "meta-llama/Llama-Guard-4-12B", "playai-tts", "black-forest-labs/FLUX.1-schnell", "mistral-moderation-latest"])
      expect(isHostedChatModel(id)).toBe(false);
  });
  it("keeps Gemini's chat models only", async () => {
    expect(isGeminiChatModel("models/gemini-2.5-flash")).toBe(true);
    expect(isGeminiChatModel("models/gemini-embedding-001")).toBe(false);
    expect(isGeminiChatModel("models/imagen-4.0-generate-001")).toBe(false);
  });
  it("renames OpenRouter's reasoning field in the stream", async () => {
    const src = new Response('data: {"choices":[{"delta":{"reasoning":"hm"}}]}\n\ndata: [DONE]\n\n').body!;
    const text = await new Response(src.pipeThrough(readReply(new ExtrasCollector(), () => undefined))).text();
    expect(text).toContain('"reasoning_content":"hm"');
    expect(text).not.toContain('"reasoning":');
  });
  it("never lets raw options replace the conversation", async () => {
    expect(mergeOptions({ model: "a", messages: [1] }, { model: "b", messages: [], seed: 1 })).toEqual({ model: "a", messages: [1], seed: 1 });
  });
});

describe("Anthropic translation", () => {
  const messages = [
    { role: "assistant", content: "Earlier reply" },
    { role: "system", content: "Be brief." },
    { role: "user", content: [{ type: "text", text: "Look" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] },
    { role: "assistant", content: null, tool_calls: [{ id: "t1", type: "function", function: { name: "run_python", arguments: '{"code":"1+1"}' } }] },
    { role: "tool", tool_call_id: "t1", content: "2" },
    { role: "tool", tool_call_id: "t2", content: "" },
  ];
  it("moves system text out, maps images and tools, and starts with the user", async () => {
    const { system, messages: out } = toAnthropicMessages(messages);
    expect(system).toBe("Be brief.");
    expect(out[0].role).toBe("user");
    expect(out.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
    expect(out[2].content).toEqual([
      { type: "text", text: "Look" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
    ]);
    expect(out[3].content).toEqual([{ type: "tool_use", id: "t1", name: "run_python", input: { code: "1+1" } }]);
    // Parallel tool results go back in one user message.
    expect(out[4].content).toEqual([
      { type: "tool_result", tool_use_id: "t1", content: "2" },
      { type: "tool_result", tool_use_id: "t2", content: "(no output)" },
    ]);
  });
  it("sends no sampling fields, floors max_tokens and asks for thinking only with Think on", async () => {
    const base = { messages: [{ role: "user", content: "hi" }], temperature: 0.7, top_p: 0.9, max_tokens: 24 };
    const off = anthropicParams("claude-x", base) as unknown as Record<string, unknown>;
    expect(off).not.toHaveProperty("temperature");
    expect(off).not.toHaveProperty("top_p");
    expect(off).not.toHaveProperty("thinking");
    expect(off.max_tokens).toBe(1024);
    const on = anthropicParams("claude-x", { ...base, chat_template_kwargs: { enable_thinking: true }, reasoning_effort: "high" });
    expect(on.thinking).toEqual({ type: "adaptive", display: "summarized" });
    expect(on.output_config).toEqual({ effort: "high" });
    const tools = anthropicParams("claude-x", { ...base, tools: [{ type: "function", function: { name: "f", parameters: { properties: { a: { type: "string" } } } } }] });
    expect(tools.tools).toEqual([{ name: "f", input_schema: { type: "object", properties: { a: { type: "string" } } }, cache_control: { type: "ephemeral" } }]);
  });
  it("marks the last tool, the system prompt and the newest message for the prompt cache", async () => {
    const params = anthropicParams("claude-x", {
      messages: [
        { role: "system", content: "Be brief." },
        { role: "user", content: "run it" },
        { role: "assistant", content: null, tool_calls: [{ id: "c1", function: { name: "f", arguments: "{}" } }] },
        { role: "tool", tool_call_id: "c1", content: "42" },
      ],
      tools: ["f", "g"].map((name) => ({ type: "function" as const, function: { name } })),
    });
    expect(params.system).toEqual([{ type: "text", text: "Be brief.", cache_control: { type: "ephemeral" } }]);
    expect(params.tools?.map((t) => "cache_control" in t)).toEqual([false, true]);
    const blocks = params.messages.flatMap((m) => m.content as { type: string; cache_control?: unknown }[]);
    expect(blocks.filter((b) => b.cache_control).map((b) => b.type)).toEqual(["tool_result"]);
    expect(anthropicParams("claude-x", { messages: [{ role: "user", content: "x" }], tool_choice: "none", tools: [{ type: "function", function: { name: "f" } }] }).tool_choice).toEqual({ type: "none" });
    expect(anthropicParams("claude-x", { messages: [{ role: "user", content: "x" }], tool_choice: "none" })).not.toHaveProperty("tool_choice");
  });
  it("streams text, thinking, tool calls and usage as OpenAI chunks", async () => {
    const events = [
      { type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "thinking" } },
      { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Hmm" } },
      { type: "content_block_start", index: 1, content_block: { type: "text" } },
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Hi" } },
      { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "t1", name: "run_python" } },
      { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '{"code":' } },
      { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '"1"}' } },
      { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 7 } },
      { type: "message_stop" },
    ];
    async function* gen() {
      for (const e of events) yield e as never;
    }
    const chunks: Record<string, unknown>[] = [];
    for await (const c of streamChunks(gen(), "claude-x")) chunks.push(c);
    const deltas = chunks.map((c) => (c.choices as { delta: unknown; finish_reason: unknown }[])[0]).filter(Boolean);
    expect(deltas.map((d) => d.delta)).toEqual([
      { reasoning_content: "Hmm" },
      { content: "Hi" },
      { tool_calls: [{ index: 0, id: "t1", type: "function", function: { name: "run_python", arguments: "" } }] },
      { tool_calls: [{ index: 0, function: { arguments: '{"code":' } }] },
      { tool_calls: [{ index: 0, function: { arguments: '"1"}' } }] },
      {},
    ]);
    expect(deltas.at(-1)?.finish_reason).toBe("tool_calls");
    expect(chunks.at(-1)?.usage).toEqual({ prompt_tokens: 10, completion_tokens: 7, total_tokens: 17 });
  });
  it("reports cache reads as OpenAI's cached prompt tokens, inside the prompt count", async () => {
    const out = toChatCompletion({
      id: "m2",
      model: "claude-x",
      content: [{ type: "text", text: "ok" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 5, cache_read_input_tokens: 900, cache_creation_input_tokens: 100, output_tokens: 3 },
    } as never);
    expect(out.usage).toEqual({ prompt_tokens: 1005, completion_tokens: 3, total_tokens: 1008, prompt_tokens_details: { cached_tokens: 900 } });
  });
  it("notes a refusal in a whole reply", async () => {
    const out = toChatCompletion({
      id: "m1",
      model: "claude-x",
      content: [{ type: "text", text: "Partial" }],
      stop_reason: "refusal",
      usage: { input_tokens: 3, output_tokens: 2 },
    } as never);
    expect(out.choices[0].message.content).toMatch(/^Partial\n\n\(The provider declined/);
    expect(out.choices[0].finish_reason).toBe("stop");
  });
});

describe("provider errors", () => {
  it("names the provider and keeps our 401 for our own sign-in", async () => {
    const res = providerError({ label: "Work" }, 401, '{"error":{"message":"bad key"}}');
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/^Work didn't accept the API key: bad key/);
  });
  // A refusal is an answer to show (400, never retried by the page); only the provider being down is retried (502).
  it.each([
    [400, 400],
    [401, 400],
    [402, 400],
    [403, 400],
    [404, 404],
    [408, 502],
    [422, 400],
    [429, 429],
    [500, 502],
    [503, 502],
    [529, 502],
  ])("provider %i -> ours %i", (theirs, ours) => {
    expect(providerError({ label: "Work" }, theirs, "x").status).toBe(ours);
  });

  it("passes on how long a limit lasts, so the page waits that long", () => {
    expect(providerError({ label: "Work" }, 429, "slow down", new Headers({ "Retry-After": "7" })).headers.get("Retry-After")).toBe("7");
    expect(providerError({ label: "Work" }, 429, "no credit left", new Headers()).headers.get("Retry-After")).toBeNull();
  });

  it("leaves out a web page sent in place of an error", async () => {
    const say = async (body: string) => ((await providerError({ label: "Work" }, 502, body).json()) as { error: string }).error;
    expect(await say("<html><body>Bad gateway</body></html>")).toBe("Work: error 502");
    expect(await say("\n<!DOCTYPE html><title>x</title>")).toBe("Work: error 502");
    expect(await say("<model> isn't loaded")).toBe("Work: <model> isn't loaded");
  });
});

describe("endpoint guard", () => {
  afterEach(() => delete process.env.NEURALGTR_LOCAL_PROVIDERS);
  it("refuses local and private addresses unless self-hosted", async () => {
    await expect(checkEndpoint("http://127.0.0.1:11434/v1")).rejects.toBeInstanceOf(EndpointError);
    await expect(checkEndpoint("http://10.0.0.5/v1")).rejects.toThrow(/public addresses/);
    await expect(checkEndpoint("file:///etc/passwd")).rejects.toThrow(/https/);
    process.env.NEURALGTR_LOCAL_PROVIDERS = "1";
    await expect(checkEndpoint("http://127.0.0.1:11434/v1")).resolves.toBeInstanceOf(URL);
  });
});

describe("account connections", () => {
  const client = { ip: "127.0.0.1", userAgent: "vitest" };
  let ana: UserRow;
  beforeEach(async () => {
    await resetDatabaseForTests();
    resetRateLimitsForTests();
    resetKeyForTests();
    resetSyncKeysForTests();
    ana = await createUser({ email: "ana@x.io", name: "Ana", password: "correct horse battery" }, client);
  });
  it("stores keys and header values encrypted and never lists them", async () => {
    const saved = await saveConnection(ana.id, { kind: "openai", label: "Work", key: "sk-supersecret-9876", headers: "OpenAI-Organization: org-secret" });
    expect(saved).toMatchObject({ label: "Work", keyHint: "9876", headerNames: ["OpenAI-Organization"] });
    expect(JSON.stringify((await listConnections(ana.id)))).not.toContain("supersecret");
    const raw = JSON.stringify(await all("SELECT * FROM provider_keys"));
    expect(raw).not.toContain("supersecret");
    expect(raw).not.toContain("org-secret");
    expect((await accountConnections(ana.id))[0]).toMatchObject({ key: "sk-supersecret-9876", headers: { "OpenAI-Organization": "org-secret" }, where: "account" });
  });
  it("saves the newer presets to the account", async () => {
    const kinds = ["cerebras", "deepseek", "fireworks", "gemini", "groq", "mistral", "together", "xai"] as const;
    for (const kind of kinds) await saveConnection(ana.id, { kind, key: `sk-${kind}-0123456789` });
    expect((await listConnections(ana.id)).map((c) => c.kind).sort()).toEqual([...kinds]);
  });
  it("keeps the key and headers on an edit that leaves them out, and deletes", async () => {
    const saved = await saveConnection(ana.id, { kind: "openai", key: "sk-supersecret-9876", headers: "X-A: 1" });
    await saveConnection(ana.id, { id: saved.id, kind: "openai", label: "Renamed", key: "", keepHeaders: true });
    expect((await accountConnections(ana.id))[0]).toMatchObject({ label: "Renamed", key: "sk-supersecret-9876", headers: { "X-A": "1" } });
    await expect(saveConnection(ana.id, { kind: "openai" })).rejects.toThrow(/API key/);
    await deleteConnection(ana.id, saved.id);
    expect(await listConnections(ana.id)).toEqual([]);
  });
  it("puts the account's connections first and adds this device's", async () => {
    const saved = await saveConnection(ana.id, { kind: "anthropic", key: "sk-ant-0123456789" });
    const dev = normalizeConnection({ kind: "custom", baseUrl: "https://my.example/v1" });
    const clash = { ...normalizeConnection({ kind: "custom", baseUrl: "https://other.example/v1" }), id: saved.id };
    const request = new Request("http://x/api/chat", { headers: { [PROVIDERS_HEADER]: encodeDeviceConnections([dev, clash]) } });
    const conns = await requestConnections(request, ana);
    expect(conns.map((c) => [c.id, c.where])).toEqual([
      [saved.id, "account"],
      [dev.id, "device"],
    ]);
    expect((await requestConnections(request, null)).map((c) => c.where)).toEqual(["device", "device"]);
  });
  it("leaves out the connections a team's managed policy doesn't allow, whatever the page sends", async () => {
    const openai = normalizeConnection({ kind: "openai", key: "sk-0123456789abcdef" });
    const gateway = normalizeConnection({ kind: "custom", baseUrl: "https://llm.corp.example/v1" });
    const elsewhere = normalizeConnection({ kind: "custom", baseUrl: "https://other.example/v1" });
    const request = new Request("http://x/api/chat", { headers: { [PROVIDERS_HEADER]: encodeDeviceConnections([openai, gateway, elsewhere]) } });
    const policy = (providers: unknown) =>
      JSON.stringify({ commands: { allow: [], deny: [] }, modes: null, sandbox: null, tools: { deny: [] }, providers });
    try {
      process.env.NEURALGTR_MANAGED_POLICY = policy({ allow: ["custom"], endpoints: ["https://llm.corp.example"] });
      expect((await requestConnections(request, null)).map((c) => c.id)).toEqual([gateway.id]);
      process.env.NEURALGTR_MANAGED_POLICY = policy({ allow: null, endpoints: null });
      expect(await requestConnections(request, null)).toHaveLength(3);
      // A policy that can't be read fails closed: no external provider at all.
      process.env.NEURALGTR_MANAGED_POLICY = "{not json";
      expect(await requestConnections(request, null)).toEqual([]);
    } finally {
      delete process.env.NEURALGTR_MANAGED_POLICY;
    }
  });
});
