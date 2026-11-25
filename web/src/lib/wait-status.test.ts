import { describe, expect, it } from "vitest";

import { waitStage } from "./wait-status";

describe("waitStage", () => {
  it("shows only the dots at first", () => {
    expect(waitStage(0)).toBeNull();
    expect(waitStage(2000, "OpenAI")).toBeNull();
  });

  it("says the GPU is starting on a slow start of our own model", () => {
    expect(waitStage(3000)?.title).toBe("Connecting to the model…");
    expect(waitStage(10_000)?.title).toBe("Starting the GPU…");
    expect(waitStage(40_000)?.title).toBe("Loading the model…");
    expect(waitStage(90_000)?.detail).toMatch(/longer than usual/);
  });

  it("names the provider for external models, never the GPU", () => {
    expect(waitStage(5000, "OpenAI")?.title).toBe("Waiting for OpenAI…");
    expect(waitStage(60_000, "OpenAI")?.title).not.toMatch(/GPU/);
  });
});
