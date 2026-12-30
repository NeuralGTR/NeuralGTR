import { createHmac } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimitsForTests } from "@/lib/server/accounts/http";

import { POST } from "./route";

/** GitHub's word that a release changed (docs/product/web.md#changelog): only a message it signed has the list read again. */

const revalidated: string[] = [];
// revalidateTag needs Next's request context, which a route called directly in a test doesn't have.
vi.mock("next/cache", () => ({ revalidateTag: (tag: string) => revalidated.push(tag), cacheTag: () => {}, cacheLife: () => {} }));

const SECRET = "a".repeat(64);
const BODY = JSON.stringify({ action: "published", release: { tag_name: "v0.2.0" } });
const signed = (body: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

const send = (headers: Record<string, string>, body = BODY) =>
  POST(
    new Request("https://neuralgtr.com/api/releases/changed", {
      method: "POST",
      headers: { "content-type": "application/json", "x-github-event": "release", "x-forwarded-for": "203.0.113.7", ...headers },
      body,
    }),
  );

beforeEach(() => {
  revalidated.length = 0;
  resetRateLimitsForTests();
  vi.stubEnv("NEURALGTR_GITHUB_WEBHOOK_SECRET", SECRET);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/releases/changed", () => {
  it("has the releases read again on a message that GitHub signed", async () => {
    expect((await send({ "x-hub-signature-256": signed(BODY) })).status).toBe(204);
    expect(revalidated).toEqual(["releases"]);
  });

  it("refuses a message without a signature, with another secret's, or changed after it was signed", async () => {
    expect((await send({})).status).toBe(401);
    expect((await send({ "x-hub-signature-256": signed(BODY, "b".repeat(64)) })).status).toBe(401);
    expect((await send({ "x-hub-signature-256": signed(BODY) }, `${BODY} `)).status).toBe(401);
    expect(revalidated).toEqual([]);
  });

  it("isn't there without a secret, or with one that could be guessed", async () => {
    for (const secret of ["", "short"]) {
      vi.stubEnv("NEURALGTR_GITHUB_WEBHOOK_SECRET", secret);
      expect((await send({ "x-hub-signature-256": signed(BODY, secret) })).status).toBe(404);
    }
    expect(revalidated).toEqual([]);
  });

  it("answers GitHub's test message and does nothing", async () => {
    expect((await send({ "x-hub-signature-256": signed(BODY), "x-github-event": "ping" })).status).toBe(204);
    expect(revalidated).toEqual([]);
  });

  it("stops reading a body that is too large, and a sender that keeps trying", async () => {
    expect((await send({}, "x".repeat(2_000_001))).status).toBe(413);
    for (let i = 0; i < 59; i++) await send({});
    expect((await send({ "x-hub-signature-256": signed(BODY) })).status).toBe(429);
    expect(revalidated).toEqual([]);
  });
});
