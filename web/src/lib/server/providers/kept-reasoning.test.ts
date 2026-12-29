import { afterEach, describe, expect, it, vi } from "vitest";

import type { ResolvedConnection } from "@/lib/models/providers";

import { anthropicChat } from "./anthropic";
import { openaiChat } from "./openai";
import type { ChatBody, OpenAIMessage } from "./shared";

/** Reasoning between tool steps (docs/product/providers.md#reasoning-between-tool-steps), through the real adapters. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

let n = 0;
/** A connection of its own per test, so nothing kept by one shows in another. */
const connection = (kind: ResolvedConnection["kind"]): ResolvedConnection =>
  ({ id: `c${++n}`, kind, label: "Test", baseUrl: "http://127.0.0.1:9/v1", key: "k", headers: {}, models: [], where: "device" }) as unknown as ResolvedConnection;

type Sent = { messages: { role: string; content: { type: string; [k: string]: unknown }[]; [k: string]: unknown }[]; [k: string]: unknown };

/** Answers each request with the next reply and records what was sent. */
function provider(...replies: (() => Response)[]): Sent[] {
  vi.stubEnv("NEURALGTR_LOCAL_PROVIDERS", "1");
  vi.stubEnv("NEURALGTR_ACCOUNTS", "off");
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (_url: unknown, init: { body: string }) => {
    sent.push(JSON.parse(init.body) as Sent);
    return replies.shift()!();
  });
  return sent;
}

const sse = (events: { type?: string }[]) => () =>
  new Response(events.map((e) => `${e.type ? `event: ${e.type}\n` : ""}data: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
const refuse = (status: number, message: string) => () => new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message } }), { status, headers: { "content-type": "application/json" } });

const claude = (id: string, thinking: string | null) =>
  sse([
    { type: "message_start", message: { usage: { input_tokens: 1, output_tokens: 1 } } } as never,
    ...((thinking === null
      ? []
      : [
          { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
          { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking } },
          { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: `sig-${id}` } },
          { type: "content_block_start", index: 1, content_block: { type: "redacted_thinking", data: `secret-${id}` } },
        ]) as never[]),
    { type: "content_block_start", index: 2, content_block: { type: "tool_use", id, name: "look", input: {} } } as never,
    { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 2 } } as never,
    { type: "message_stop" },
  ]);

const user = (content: string): OpenAIMessage => ({ role: "user", content });
const step = (id: string, output = `result ${id}`): OpenAIMessage[] => [
  { role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name: "look", arguments: "{}" } }] },
  { role: "tool", tool_call_id: id, content: output },
];
const body = (...messages: OpenAIMessage[]): ChatBody => ({
  stream: true,
  messages: [{ role: "system", content: "Be brief." }, ...messages],
  tools: [{ type: "function", function: { name: "look" } }],
});
const signal = new AbortController().signal;
const run = async (r: Promise<Response>) => (await r).text();
const thinkingIn = (s: Sent) => s.messages.flatMap((m) => m.content.filter((b) => b.type.includes("thinking")).map((b) => b.signature ?? b.data));

describe("Claude's thinking between tool steps", () => {
  it("goes back whole and unchanged, in front of the calls it led to", async () => {
    const conn = connection("anthropic");
    const sent = provider(claude("a", "Look first."), claude("b", ""), claude("c", null));
    await run(anthropicChat(conn, "claude-x", body(user("hi")), signal));
    await run(anthropicChat(conn, "claude-x", body(user("hi"), ...step("a")), signal));
    await run(anthropicChat(conn, "claude-x", body(user("hi"), ...step("a"), ...step("b")), signal));
    expect(sent[1].messages[1].content).toEqual([
      { type: "thinking", thinking: "Look first.", signature: "sig-a" },
      { type: "redacted_thinking", data: "secret-a" },
      { type: "tool_use", id: "a", name: "look", input: {} },
    ]);
    // Blocks whose text is empty count as much as the others.
    expect(thinkingIn(sent[2])).toEqual(["sig-a", "secret-a", "sig-b", "secret-b"]);
  });

  it("leaves out thinking whose surroundings changed, and never one from between two it sends", async () => {
    const conn = connection("anthropic");
    const sent = provider(claude("a", "1"), claude("b", "2"), claude("c", "3"), claude("d", "4"), claude("e", "5"));
    await run(anthropicChat(conn, "claude-x", body(user("hi")), signal));
    await run(anthropicChat(conn, "claude-x", body(user("hi"), ...step("a")), signal));
    // An old output shortened: b was made after the whole one, so only a is still valid.
    const short = [user("hi"), ...step("a", "short")];
    await run(anthropicChat(conn, "claude-x", body(...short, ...step("b")), signal));
    expect(thinkingIn(sent[2])).toEqual(["sig-a", "secret-a"]);
    // c was made after a alone: both go back, b stays out.
    await run(anthropicChat(conn, "claude-x", body(...short, ...step("b"), ...step("c")), signal));
    expect(thinkingIn(sent[3])).toEqual(["sig-a", "secret-a", "sig-c", "secret-c"]);
    // Another system prompt: none of it is valid any more.
    const changed = body(...short, ...step("b"), ...step("c"));
    changed.messages[0] = { role: "system", content: "Be long." };
    await run(anthropicChat(conn, "claude-x", changed, signal));
    expect(thinkingIn(sent[4])).toEqual([]);
  });

  it("is sent only to the connection and model it came from", async () => {
    const conn = connection("anthropic");
    const sent = provider(claude("a", "1"), claude("b", "2"), claude("c", "3"));
    await run(anthropicChat(conn, "claude-x", body(user("hi")), signal));
    await run(anthropicChat(conn, "claude-y", body(user("hi"), ...step("a")), signal));
    await run(anthropicChat({ ...conn, key: "someone else's" }, "claude-x", body(user("hi"), ...step("a")), signal));
    expect([...thinkingIn(sent[1]), ...thinkingIn(sent[2])]).toEqual([]);
  });

  it("is dropped when Claude refuses it, and the reply still comes", async () => {
    const conn = connection("anthropic");
    const sent = provider(claude("a", "1"), refuse(400, "messages.1.content.0: `thinking` block is bound to a different conversation"), claude("b", "2"), claude("c", "3"));
    await run(anthropicChat(conn, "claude-x", body(user("hi")), signal));
    const res = await anthropicChat(conn, "claude-x", body(user("hi"), ...step("a")), signal);
    expect(res.status).toBe(200);
    await res.text();
    expect(thinkingIn(sent[1])).toHaveLength(2);
    expect(thinkingIn(sent[2])).toEqual([]);
    // b was made without a's thinking, so a's doesn't come back in front of it.
    await run(anthropicChat(conn, "claude-x", body(user("hi"), ...step("a"), ...step("b")), signal));
    expect(thinkingIn(sent[3])).toEqual(["sig-b", "secret-b"]);
  });
});

describe("OpenAI-compatible reasoning between tool steps", () => {
  const delta = (d: Record<string, unknown>) => ({ choices: [{ index: 0, delta: d, finish_reason: null }] }) as { type?: string };
  const withText = (...messages: OpenAIMessage[]) => body(...messages.map((m) => (m.role === "assistant" ? { ...m, reasoning_content: "I should look." } : m)));

  it("gives OpenRouter its signed details back, its pieces joined, in place of the text", async () => {
    const conn = connection("openrouter");
    const reply = sse([
      delta({ reasoning_details: [{ type: "reasoning.text", index: 0, text: "Look " }] }),
      delta({ reasoning_details: [{ type: "reasoning.text", index: 0, text: "first.", signature: "s" }] }),
      delta({ reasoning_details: [{ type: "reasoning.encrypted", index: 1, data: "x" }] }),
      delta({ tool_calls: [{ index: 0, id: "a", function: { name: "look", arguments: "{}" } }] }),
    ]);
    const sent = provider(reply, reply);
    await run(openaiChat(conn, "x/y", body(user("hi")), signal));
    await run(openaiChat(conn, "x/y", withText(user("hi"), ...step("a")), signal));
    expect(sent[1].messages[2].reasoning_details).toEqual([
      { type: "reasoning.text", index: 0, text: "Look first.", signature: "s" },
      { type: "reasoning.encrypted", index: 1, data: "x" },
    ]);
    expect(sent[1].messages[2]).not.toHaveProperty("reasoning_content");
  });

  it("gives Gemini the signature of each call back with it, and no field it doesn't know", async () => {
    const conn = connection("gemini");
    const google = { google: { thought_signature: "g" } };
    const reply = sse([delta({ tool_calls: [{ index: 0, id: "a", function: { name: "look", arguments: "{}" }, extra_content: google }] })]);
    const sent = provider(reply, reply);
    await run(openaiChat(conn, "gemini-x", body(user("hi")), signal));
    await run(openaiChat(conn, "gemini-x", withText(user("hi"), ...step("a")), signal));
    expect(sent[1].messages[2].tool_calls).toEqual([{ id: "a", type: "function", function: { name: "look", arguments: "{}" }, extra_content: google }]);
    expect(sent[1].messages[2]).not.toHaveProperty("reasoning_content");
  });

  it("sends the text only to providers that take it, and once refused sends that model none", async () => {
    const ok = sse([delta({ content: "done" })]);
    const steps = withText(user("hi"), ...step("a"));
    let sent = provider(ok, ok);
    await run(openaiChat(connection("deepseek"), "m", steps, signal));
    await run(openaiChat(connection("mistral"), "m", steps, signal));
    expect(sent.map((s) => s.messages[2].reasoning_content)).toEqual(["I should look.", undefined]);
    const strict = { ...connection("custom"), baseUrl: "http://127.0.0.1:9/strict" };
    sent = provider(refuse(422, "Extra inputs are not permitted: reasoning_content"), ok, ok);
    expect((await openaiChat(strict, "m", steps, signal)).status).toBe(200);
    await run(openaiChat(strict, "m", steps, signal));
    expect(sent.map((s) => s.messages[2].reasoning_content)).toEqual(["I should look.", undefined, undefined]);
  });

  it("passes on a refusal that has nothing to do with reasoning", async () => {
    const sent = provider(refuse(400, "No credit left."));
    const res = await openaiChat(connection("deepseek"), "m", withText(user("hi"), ...step("a")), signal);
    expect(await res.json()).toEqual({ error: "Test: No credit left." });
    expect(sent).toHaveLength(1);
  });
});
