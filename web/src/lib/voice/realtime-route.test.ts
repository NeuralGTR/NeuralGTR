import { afterEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/voice/realtime/route";
import { encodeDeviceConnections, externalModelId, normalizeConnection, PROVIDERS_HEADER } from "@/lib/models/providers";

// No network in tests: OpenAI's address resolves to a public one without asking DNS (the SSRF guard checks it).
vi.mock("node:dns/promises", () => ({ lookup: async () => [{ address: "162.159.140.245", family: 4 }] }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const sdp = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n";
const post = (conn: ReturnType<typeof normalizeConnection>, model: string) =>
  POST(
    new Request("http://localhost/api/voice/realtime", {
      method: "POST",
      headers: { "Content-Type": "application/json", [PROVIDERS_HEADER]: encodeDeviceConnections([conn]) },
      body: JSON.stringify({ model: externalModelId(conn.id, model), sdp }),
    }),
  );

describe("POST /api/voice/realtime", () => {
  it("starts the call on the OpenAI connection's key and hands back OpenAI's answer", async () => {
    vi.stubEnv("NEURALGTR_ACCOUNTS", "off");
    const fetch = vi.fn(async () => new Response("v=0\r\nanswer", { status: 201 }));
    vi.stubGlobal("fetch", fetch);
    const openai = normalizeConnection({ kind: "openai", key: "sk-0123456789abcdef" });
    const res = await post(openai, "gpt-5");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("v=0\r\nanswer");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/realtime/calls");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-0123456789abcdef");
    const form = init.body as FormData;
    expect(form.get("sdp")).toBe(sdp);
    expect(JSON.parse(String(form.get("session")))).toMatchObject({ model: "gpt-realtime", audio: { output: { voice: "marin" } } });
  });

  it("refuses another provider's connection without calling it", async () => {
    vi.stubEnv("NEURALGTR_ACCOUNTS", "off");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const res = await post(normalizeConnection({ kind: "anthropic", key: "sk-ant-0123456789" }), "claude-x");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/OpenAI connection/);
    expect(fetch).not.toHaveBeenCalled();
  });
});
