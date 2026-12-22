import { afterEach, describe, expect, it, vi } from "vitest";

import { POST } from "./route";

vi.mock("node:dns/promises", () => ({ lookup: async () => [{ address: "162.159.140.245", family: 4 }] }));

// Never the checkout's own database.
process.env.NEURALGTR_DB = "memory://";

const ask = async () => {
  const connection = { id: "test0001", kind: "custom", label: "Mine", baseUrl: "https://models.example.com/v1", key: "", models: [], headers: {} };
  return (await POST(new Request("http://localhost/api/providers/test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ connection }) }))).json();
};

describe("testing a connection (docs/product/providers.md)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("says in plain words that nothing answers", async () => {
    for (const e of [new TypeError("fetch failed"), new DOMException("The operation was aborted due to timeout", "TimeoutError")]) {
      vi.stubGlobal("fetch", async () => Promise.reject(e));
      expect(await ask()).toEqual({ ok: false, error: "Nothing answers at this address. Check it, and that the server is running." });
    }
  });
});
