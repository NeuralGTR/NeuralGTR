import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET, POST } from "@/app/api/media/route";
import { MEDIA_LIMITS } from "@/lib/media/media";
import { encodeDeviceConnections, normalizeConnection, PROVIDERS_HEADER } from "@/lib/models/providers";

import { resetRateLimitsForTests } from "./accounts/http";
import { resetDatabaseForTests } from "./accounts/db";
import { claimMedia, returnMedia, sniffImage } from "./media";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString("base64");
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]).toString("base64");

type Seen = { url: string; headers: Record<string, string>; body: unknown };

/** Stands in for the providers: answers by URL and records every request the server made. */
function provider(answer: (url: string) => Response): Seen[] {
  const seen: Seen[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      seen.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return answer(url);
    }),
  );
  return seen;
}

const xai = normalizeConnection({ kind: "xai", key: "xai-0123456789abcdef" });
const gemini = normalizeConnection({ kind: "gemini", key: "AIza0123456789abcdef" });
const anthropic = normalizeConnection({ kind: "anthropic", key: "sk-ant-0123456789abcdef" });

const send = (conns: (typeof xai)[], body: unknown) =>
  POST(new Request("http://localhost/api/media", { method: "POST", headers: { "Content-Type": "application/json", [PROVIDERS_HEADER]: encodeDeviceConnections(conns) }, body: JSON.stringify(body) }));
const poll = (conns: (typeof xai)[], connection: string, job: string) =>
  GET(new Request(`http://localhost/api/media?${new URLSearchParams({ connection, job })}`, { headers: { [PROVIDERS_HEADER]: encodeDeviceConnections(conns) } }));

describe("image and video generation", () => {
  beforeEach(async () => {
    await resetDatabaseForTests();
    resetRateLimitsForTests();
    // The providers' hosts are stubbed, so the guard's DNS lookup is skipped (CI has no network).
    process.env.NEURALGTR_LOCAL_PROVIDERS = "1";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    delete process.env.NEURALGTR_LOCAL_PROVIDERS;
  });

  it("makes a picture with the user's provider and says what it cost", async () => {
    const seen = provider(() => Response.json({ data: [{ b64_json: PNG }] }));
    const res = await send([anthropic, xai], { kind: "image", prompt: "a lighthouse at dusk", aspect: "16:9" });
    expect(await res.json()).toEqual({ status: "done", mime: "image/png", data: PNG, provider: "xAI", model: "grok-imagine-image", cost: 0.02 });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: "https://api.x.ai/v1/images/generations", headers: { authorization: `Bearer ${xai.key}` } });
    expect(seen[0].body).toMatchObject({ model: "grok-imagine-image", prompt: "a lighthouse at dusk", n: 1, aspect_ratio: "16:9", response_format: "b64_json" });
  });

  it("says plainly when no provider makes it, or the provider declined, and checks the ask first", async () => {
    provider(() => Response.json({ data: [] }));
    const none = await send([anthropic], { kind: "image", prompt: "x" });
    expect(none.status).toBe(404);
    expect((await none.json()).error).toMatch(/Add an OpenAI, xAI or Google Gemini key/);
    const declined = await send([xai], { kind: "image", prompt: "x" });
    expect(declined.status).toBe(502);
    expect((await declined.json()).error).toMatch(/sent no picture back/);
    expect((await send([xai], { kind: "audio", prompt: "x" })).status).toBe(400);
    expect((await send([xai], { kind: "image", prompt: "x".repeat(MEDIA_LIMITS.prompt + 1) })).status).toBe(400);
  });

  it("starts a video, polls it, and sends the key only to the provider's own host when following its download link", async () => {
    const op = "models/veo-3.1-fast-generate-preview/operations/abc123";
    const base = "https://generativelanguage.googleapis.com/v1beta";
    const seen = provider((url) => {
      if (url.endsWith(":predictLongRunning")) return Response.json({ name: op });
      if (url === `${base}/${op}`) return Response.json({ done: true, response: { generateVideoResponse: { generatedSamples: [{ video: { uri: `${base}/files/v1:download?alt=media` } }] } } });
      if (url.startsWith(`${base}/files/`)) return new Response(null, { status: 302, headers: { location: "https://storage.example/v1.mp4" } });
      return new Response(Buffer.from("mp4 bytes"), { status: 200 });
    });
    const started = await (await send([gemini], { kind: "video", prompt: "waves", seconds: 5, aspect: "1:1" })).json();
    // Veo makes 4, 6 or 8 seconds, wide or tall: 5 s square becomes 4 s wide, priced at that.
    expect(started).toEqual({ status: "running", job: op, connection: gemini.id, provider: "Google Gemini", model: "veo-3.1-fast-generate-preview", cost: 0.4 });
    expect(seen[0].body).toMatchObject({ parameters: { durationSeconds: 4, aspectRatio: "16:9" } });
    const done = await (await poll([gemini], gemini.id, op)).json();
    expect(done).toMatchObject({ status: "done", mime: "video/mp4", data: Buffer.from("mp4 bytes").toString("base64") });
    const keyed = seen.filter((s) => s.headers["x-goog-api-key"] === gemini.key).map((s) => new URL(s.url).host);
    expect(new Set(keyed)).toEqual(new Set(["generativelanguage.googleapis.com"]));
    expect(seen.at(-1)).toMatchObject({ url: "https://storage.example/v1.mp4", headers: {} });
    // A job id the server didn't hand out is refused before anything is fetched.
    const before = seen.length;
    expect((await poll([gemini], gemini.id, "../../admin")).status).toBe(502);
    expect(seen).toHaveLength(before);
  });

  it("caps each kind per day, gives back a claim when nothing was made, and starts over the next day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-27T10:00:00Z"));
    const who = "user-cap-test";
    for (let i = 0; i < MEDIA_LIMITS.perDay.video; i++) expect(claimMedia(who, "video")).toBeNull();
    expect(claimMedia(who, "video")).toMatch(/today's 10 videos/);
    // Pictures are counted apart.
    expect(claimMedia(who, "image")).toBeNull();
    returnMedia(who, "video");
    expect(claimMedia(who, "video")).toBeNull();
    expect(claimMedia(who, "video")).not.toBeNull();
    vi.setSystemTime(new Date("2026-11-28T00:00:01Z"));
    expect(claimMedia(who, "video")).toBeNull();
  });

  it("tells a picture's type from its first bytes", () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(JPEG)).toBe("image/jpeg");
    expect(sniffImage(Buffer.from("RIFF\0\0\0\0WEBPVP8 ").toString("base64"))).toBe("image/webp");
  });
});
