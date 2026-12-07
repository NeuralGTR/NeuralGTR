import { afterEach, describe, expect, it, vi } from "vitest";

import { WARM_MS, markModelActive, modelWarm, waitStage } from "./wait-status";

describe("waitStage", () => {
  it("shows only the dots at first", () => {
    expect(waitStage(0)).toBeNull();
    expect(waitStage(2000, { provider: "OpenAI" })).toBeNull();
    expect(waitStage(2000, { warm: true, files: true })).toBeNull();
  });

  it("says the GPU is starting on a slow start of our own model when it may be off", () => {
    expect(waitStage(3000)?.title).toBe("Connecting to the model…");
    expect(waitStage(10_000)?.title).toBe("Starting the GPU…");
    expect(waitStage(40_000)?.title).toBe("Loading the model…");
    expect(waitStage(90_000)?.detail).toMatch(/longer than usual/);
  });

  it("never mentions the GPU starting when our model answered a moment ago", () => {
    for (const ms of [3000, 10_000, 40_000, 90_000]) {
      expect(waitStage(ms, { warm: true })?.title).not.toMatch(/GPU|Loading|starting/i);
      expect(waitStage(ms, { warm: true, files: true })?.title).not.toMatch(/GPU|Loading|starting/i);
    }
    expect(waitStage(10_000, { warm: true, files: true })?.title).toBe("Reading your files…");
    expect(waitStage(10_000, { warm: true })?.title).toBe("Working on it…");
  });

  it("says files are being read first when attachments were sent", () => {
    expect(waitStage(3000, { files: true })?.title).toBe("Reading your files…");
  });

  it("names the provider for external models, never the GPU", () => {
    expect(waitStage(5000, { provider: "OpenAI" })?.title).toBe("Waiting for OpenAI…");
    expect(waitStage(60_000, { provider: "OpenAI" })?.title).not.toMatch(/GPU/);
  });

  it("says the provider is working before it suggests busy servers", () => {
    // Writing a long tool call or reading screenshots takes a provider's model well over 20 s.
    expect(waitStage(30_000, { provider: "Anthropic" })?.title).toBe("Anthropic is working on it…");
    expect(JSON.stringify(waitStage(60_000, { provider: "Anthropic" }))).not.toMatch(/busy/);
    expect(waitStage(95_000, { provider: "Anthropic" })?.detail).toMatch(/busy/);
  });
});

describe("a model on this computer", () => {
  // It is already running when a reply starts: "Waiting for This Mac: …" read as the model still loading.
  it("says the computer is reading, never that it waits for the model or that servers are busy", () => {
    const provider = "This Mac: Qwen3.5 9B";
    expect(waitStage(1000, { provider })).toBeNull();
    expect(waitStage(5000, { provider })?.title).toBe("Your computer is reading the request…");
    expect(waitStage(30_000, { provider })?.title).toBe("Your computer is reading the request…");
    expect(waitStage(90_000, { provider })?.detail).toMatch(/memory/);
    for (const ms of [5000, 30_000, 90_000]) expect(JSON.stringify(waitStage(ms, { provider }))).not.toMatch(/servers|GPU|Waiting/);
  });
});

describe("modelWarm", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is warm only within WARM_MS of our model's last answer", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) } });
    expect(modelWarm(1_000_000)).toBe(false);
    markModelActive(1_000_000);
    expect(modelWarm(1_000_000 + WARM_MS - 1)).toBe(true);
    expect(modelWarm(1_000_000 + WARM_MS)).toBe(false);
  });
});
