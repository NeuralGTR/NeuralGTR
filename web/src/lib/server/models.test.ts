import { afterEach, describe, expect, it, vi } from "vitest";

import { askModel } from "./models";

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
