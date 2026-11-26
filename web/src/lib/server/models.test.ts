import { afterEach, describe, expect, it, vi } from "vitest";

import { askModel, chatCompletions } from "./models";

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

  it("keeps provider options out of our servers' requests", async () => {
    expect(await sent({ model: "gpt-oss-20b", provider_options: { seed: 7 } })).not.toHaveProperty("provider_options");
  });
});
