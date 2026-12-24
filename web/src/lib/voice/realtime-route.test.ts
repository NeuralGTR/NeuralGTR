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
const post = (conn: ReturnType<typeof normalizeConnection>, model: string, line: object = { sdp }) =>
  POST(
    new Request("http://localhost/api/voice/realtime", {
      method: "POST",
      headers: { "Content-Type": "application/json", [PROVIDERS_HEADER]: encodeDeviceConnections([conn]) },
      body: JSON.stringify({ model: externalModelId(conn.id, model), ...line }),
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

  it("gives the native app a secret for one call, and only in the desktop app", async () => {
    vi.stubEnv("NEURALGTR_ACCOUNTS", "off");
    const fetch = vi.fn(async () => Response.json({ value: "made-up-pass", expires_at: 1 }));
    vi.stubGlobal("fetch", fetch);
    const openai = normalizeConnection({ kind: "openai", key: "sk-0123456789abcdef" });
    expect((await post(openai, "gpt-5", { socket: true })).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
    vi.stubEnv("NEURALGTR_SURFACE", "desktop");
    const res = await post(openai, "gpt-5", { socket: true });
    expect(await res.json()).toEqual({ secret: "made-up-pass", model: "gpt-realtime" });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/realtime/client_secrets");
    expect(JSON.parse(String(init.body))).toMatchObject({ expires_after: { anchor: "created_at", seconds: 60 }, session: { type: "realtime", audio: { input: { format: { rate: 24_000 } } } } });
  });
});
