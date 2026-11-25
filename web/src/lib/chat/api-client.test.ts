import { describe, expect, it } from "vitest";
import { rateLimitWait } from "./api-client";

const res = (status: number, retryAfter?: string) => ({ status, headers: new Headers(retryAfter ? { "Retry-After": retryAfter } : {}) });

describe("agent steps and the rate limit", () => {
  it("waits the time the server names, then tries again", () => {
    expect(rateLimitWait(res(429, "3"), { rateLimit: true }, 0)).toBe(3000);
    expect(rateLimitWait(res(429), { rateLimit: true }, 0)).toBe(5000);
    expect(rateLimitWait(res(429, "600"), { rateLimit: true }, 0)).toBe(60_000);
  });
  it("gives up on other errors, the daily limit, and after a few tries", () => {
    expect(rateLimitWait(res(500), { rateLimit: true }, 0)).toBeNull();
    expect(rateLimitWait(res(429, "3"), {}, 0)).toBeNull();
    expect(rateLimitWait(res(429, "3"), { rateLimit: true }, 6)).toBeNull();
  });
});
