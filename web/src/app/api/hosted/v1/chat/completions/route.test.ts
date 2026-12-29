import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// This deployment's content setting, read when the config loads: the hosted endpoint applies it to every chat.
vi.hoisted(() => {
  process.env.NEURALGTR_CONTENT_POLICY = "no-explicit";
});

import { GET } from "@/app/api/hosted/v1/models/route";
import { POST } from "@/app/api/hosted/v1/chat/completions/route";
import { NO_EXPLICIT_INSTRUCTION } from "@/lib/content-policy";
import { guestSubject, recordSpend } from "@/lib/server/accounts/allowance";
import { all, resetDatabaseForTests } from "@/lib/server/accounts/db";
import { resetRateLimitsForTests } from "@/lib/server/accounts/http";
import { updateSettings } from "@/lib/server/accounts/store";

const GUEST = "2001:db8:5:6::1";
const SUBJECT = guestSubject("2001:db8:5:6::/64");

/** What llama-server sends: one delta, then the usage chunk with its timings (500 ms of model time). */
const USAGE = { usage: { prompt_tokens: 10, completion_tokens: 5 }, timings: { prompt_ms: 100, predicted_ms: 400 } };
const streamed = () =>
  new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content: "Hi" } }] })}\n\ndata: ${JSON.stringify({ choices: [], ...USAGE })}\n\ndata: [DONE]\n\n`,
    { headers: { "Content-Type": "text/event-stream" } },
  );
const whole = () => Response.json({ choices: [{ message: { content: "A title" } }], ...USAGE });

/** The GPUs: a declared model list, and the chat requests they got. */
function gpus() {
  const sent: Record<string, unknown>[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/v1/models")) return Response.json({ data: [{ id: "open-model", context_length: 65536, architecture: { input_modalities: ["image"] } }] });
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    sent.push(body);
    return body.stream ? streamed() : whole();
  });
  vi.stubGlobal("fetch", fetchMock);
  return { sent, fetchMock };
}

const ask = (body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/hosted/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": GUEST },
      body: JSON.stringify(body),
    }),
  );
const message = (extra: Record<string, unknown> = {}) => ask({ model: "open-model", stream: true, messages: [{ role: "user", content: "Hi" }], ...extra });
const helper = () => ask({ model: "open-model", stream: false, messages: [{ role: "user", content: "Title this chat" }] });

/** Model time charged to the guest so far (charging runs after the reply ends). */
const spent = async () => Number((await all<{ ms: string }>("SELECT COALESCE(SUM(ms), 0) AS ms FROM spend WHERE subject = $1", [SUBJECT]))[0].ms);

describe("hosted models for NeuralGTR Desktop (docs/product/desktop.md#hosted-models)", () => {
  beforeEach(async () => {
    delete process.env.NEURALGTR_ACCOUNTS;
    await resetDatabaseForTests();
    resetRateLimitsForTests();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("lists only this deployment's models, in a model server's format, tagged with its content setting", async () => {
    gpus();
    const res = await GET(new Request("http://localhost/api/hosted/v1/models"));
    expect(await res.json()).toEqual({
      object: "list",
      data: [{ id: "open-model", object: "model", owned_by: "neuralgtr", context_length: 65536, architecture: { input_modalities: ["image"] }, filtered: true }],
    });
  });

  it("streams a message, applies the content setting, asks for usage and charges its model time", async () => {
    const { sent } = gpus();
    const res = await message({ web_search: "on", reply_id: "r1" });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('"content":"Hi"');
    const [body] = sent;
    expect(body).not.toHaveProperty("web_search");
    expect(body).not.toHaveProperty("reply_id");
    expect(body.stream_options).toEqual({ include_usage: true });
    expect(body.messages).toEqual([{ role: "system", content: NO_EXPLICIT_INSTRUCTION }, { role: "user", content: "Hi" }]);
    await vi.waitFor(async () => expect(await spent()).toBe(500));
  });

  it("charges a helper call's model time without counting it as a message", async () => {
    gpus();
    await updateSettings({ perMinute: 1 });
    for (let i = 0; i < 3; i++) {
      const res = await helper();
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ choices: [{ message: { content: "A title" } }] });
    }
    await vi.waitFor(async () => expect(await spent()).toBe(1500));
    // The one message a minute is still there, and the next one is held to it.
    expect((await message()).status).toBe(200);
    expect((await message()).status).toBe(429);
  });

  it("holds messages and helper calls alike to the guest allowance", async () => {
    gpus();
    await updateSettings({ guestWindow: 1 });
    await recordSpend(SUBJECT, 60_000);
    for (const res of [await message(), await helper()]) {
      expect(res.status).toBe(429);
      expect(await res.json()).toMatchObject({ allowance: "window", signIn: true });
    }
  });

  it.each([
    ["a provider's model", { model: "ext:abc:gpt", messages: [] }],
    ["no model", { messages: [{ role: "user", content: "Hi" }] }],
    ["no messages", { model: "open-model" }],
  ])("refuses %s without calling a GPU", async (_name, body) => {
    const { fetchMock } = gpus();
    expect((await ask(body)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
