import { afterEach, describe, expect, it, vi } from "vitest";

import { encodeDeviceConnections, externalModelId, normalizeConnection, PROVIDERS_HEADER } from "@/lib/models/providers";

import { askModel, chatCompletions } from "./models";
import { withConnections } from "./providers/context";

afterEach(() => vi.unstubAllGlobals());

describe("askModel", () => {
  it("turns thinking off for helper calls whatever the server's default is", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).endsWith("/v1/models")) return Response.json({ data: [] });
        bodies.push(JSON.parse(String(init?.body)));
        return Response.json({
          choices: [{ message: { content: "A title" } }],
        });
      }),
    );
    expect(await askModel("m", "Label the chat", new AbortController().signal)).toBe("A title");
    expect(bodies[0].chat_template_kwargs).toEqual({ enable_thinking: false });
  });

  it("asks again with room to think when a reasoning model spent the whole budget thinking", async () => {
    // gpt-oss thinks whatever enable_thinking says; its first answer is all reasoning, cut at max_tokens.
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).endsWith("/v1/models")) return Response.json({ data: [] });
        const body = JSON.parse(String(init?.body));
        bodies.push(body);
        return Response.json({
          choices: [
            body.reasoning_effort
              ? { message: { content: '{"changes": []}' }, finish_reason: "stop" }
              : { message: { content: "", reasoning_content: "We need to..." }, finish_reason: "length" },
          ],
        });
      }),
    );
    expect(await askModel("gpt-oss-20b", "Memory changes?", new AbortController().signal, { maxTokens: 300 })).toBe('{"changes": []}');
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toMatchObject({ reasoning_effort: "low", max_tokens: 2348 });
    expect(bodies[1]).not.toHaveProperty("chat_template_kwargs");
  });

  it("doesn't ask again for an answer that is empty on purpose", async () => {
    const fetch = vi.fn(async (url: string) =>
      String(url).endsWith("/v1/models") ? Response.json({ data: [] }) : Response.json({ choices: [{ message: { content: "" }, finish_reason: "stop" }] }),
    );
    vi.stubGlobal("fetch", fetch);
    expect(await askModel("gpt-oss-20b", "Anything?", new AbortController().signal)).toBe("");
    expect(fetch.mock.calls.filter(([u]) => !String(u).endsWith("/v1/models"))).toHaveLength(1);
  });
});

describe("chatCompletions", () => {
  // The body each call sends to our model server.
  async function sent(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).endsWith("/v1/models")) return Response.json({ data: [] });
        bodies.push(JSON.parse(String(init?.body)));
        return Response.json({ choices: [] });
      }),
    );
    await chatCompletions(body, new AbortController().signal);
    return bodies[0];
  }

  it("passes reasoning effort to our servers only at a level the model's template takes", async () => {
    expect((await sent({ model: "gpt-oss-20b", reasoning_effort: "high" })).reasoning_effort).toBe("high");
    expect((await sent({ model: "qwen3.8-27b", reasoning_effort: "xhigh" })).reasoning_effort).toBe("xhigh");
    // Qwen3.8's template has no "high" (llama-server would answer 400), and Qwen3.6 has no effort at all.
    expect(await sent({ model: "qwen3.8-27b", reasoning_effort: "high" })).not.toHaveProperty("reasoning_effort");
    expect(await sent({ model: "qwen3.6-35b-a3b", reasoning_effort: "low" })).not.toHaveProperty("reasoning_effort");
  });

  it("sends video only to a model its server watches videos with", async () => {
    const models = [{ id: "watcher", architecture: { input_modalities: ["image", "video"] } }, { id: "reader", architecture: { input_modalities: ["image"] } }];
    const posts: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).endsWith("/v1/models")) return Response.json({ data: models });
        posts.push(JSON.parse(String(init?.body)).model);
        return Response.json({ choices: [] });
      }),
    );
    const messages = [{ role: "user", content: [{ type: "video_url", video_url: { url: "data:video/mp4;base64,AA" } }, { type: "text", text: "hi" }] }];
    const refused = await chatCompletions({ model: "reader", messages }, new AbortController().signal);
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toMatch(/marked Video/);
    expect((await chatCompletions({ model: "watcher", messages }, new AbortController().signal)).status).toBe(200);
    expect(posts).toEqual(["watcher"]);
  });

  it("refuses video for the user's own connection unless it takes video_url parts", async () => {
    const fetch = vi.fn(async () => Response.json({ choices: [] }));
    vi.stubGlobal("fetch", fetch);
    const anthropic = normalizeConnection({ kind: "anthropic", key: "sk-ant-0123456789" });
    const request = new Request("http://x/api/chat", { headers: { [PROVIDERS_HEADER]: encodeDeviceConnections([anthropic]) } });
    const messages = [{ role: "user", content: [{ type: "video_url", video_url: { url: "data:video/mp4;base64,AA" } }, { type: "text", text: "hi" }] }];
    const res = await withConnections(request, null, () => chatCompletions({ model: externalModelId(anthropic.id, "claude-x"), messages }, new AbortController().signal));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/marked Video/);
    expect(fetch).not.toHaveBeenCalled();

    // An OpenAI-compatible endpoint (here a local llama-server) gets the clip as it is.
    vi.stubEnv("NEURALGTR_LOCAL_PROVIDERS", "1");
    const local = normalizeConnection({ kind: "custom", baseUrl: "http://127.0.0.1:8090/v1" });
    const localRequest = new Request("http://x/api/chat", { headers: { [PROVIDERS_HEADER]: encodeDeviceConnections([local]) } });
    const ok = await withConnections(localRequest, null, () => chatCompletions({ model: externalModelId(local.id, "qwen-vl"), messages, stream: false }, new AbortController().signal));
    expect(ok.status).toBe(200);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toBe("http://127.0.0.1:8090/v1/chat/completions");
    expect(JSON.parse(String(init.body)).messages[0].content[0].type).toBe("video_url");
    vi.unstubAllEnvs();
  });

  it("keeps provider options out of our servers' requests", async () => {
    expect(await sent({ model: "gpt-oss-20b", provider_options: { seed: 7 } })).not.toHaveProperty("provider_options");
  });
});
