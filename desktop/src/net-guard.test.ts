import { describe, expect, it, vi } from "vitest";

// DNS answers are fixed here so the connect-time check can be tested without the network.
vi.mock("node:dns", async (orig) => {
  const real = await orig<typeof import("node:dns")>();
  const answers: Record<string, string> = { "intranet.example.com": "10.1.2.3", "rebind.example.com": "127.0.0.1" };
  return {
    ...real,
    lookup: (host: string, _o: unknown, cb: (e: Error | null, a: { address: string; family: number }[]) => void) => cb(null, [{ address: answers[host] ?? "10.0.0.1", family: 4 }]),
  };
});

import { isPublicIp } from "@/lib/search/url-guard";

const { guardedGet, httpsUrl } = await import("./net-guard");

describe("net guard", () => {
  it.each([
    ["8.8.8.8", true],
    ["2606:4700::1111", true],
    ["10.0.0.1", false],
    ["127.0.0.1", false],
    ["169.254.169.254", false],
    ["100.64.0.1", false],
    ["192.168.1.1", false],
    ["::1", false],
    ["::ffff:127.0.0.1", false],
    ["::ffff:7f00:1", false],
    ["fd00::1", false],
    ["fe80::1", false],
    ["2002:0a00:0001::", false],
  ])("only public addresses (the SSRF guard's isPublicIp): %s → %s", (ip, want) => {
    expect(isPublicIp(ip)).toBe(want);
  });

  it.each([
    ["https://skills.example.com/x.json", true, true],
    ["http://skills.example.com/x.json", true, false],
    ["https://u:p@skills.example.com/", true, false],
    ["https://localhost/", true, false],
    ["https://printer.local/", true, false],
    ["https://intranet/", true, false],
    ["https://10.0.0.1/", true, false],
    ["https://[::1]/", true, false],
    ["https://8.8.8.8/", true, true],
    // A team's settings server may be on the company network: allowed only when publicOnly is off, still https.
    ["https://policy.corp.internal/x", false, true],
    ["http://policy.corp.internal/x", false, false],
  ])("httpsUrl(%s, publicOnly=%s) passes: %s", (url, publicOnly, ok) => {
    expect(!!httpsUrl(url, publicOnly)).toBe(ok);
  });

  it("refuses a public-looking name that resolves to a private address, at connect time", async () => {
    await expect(guardedGet("https://intranet.example.com/index.json", { maxBytes: 1000 })).rejects.toThrow("private or local address");
    await expect(guardedGet("https://rebind.example.com/index.json", { maxBytes: 1000 })).rejects.toThrow("private or local address");
  });

  it("refuses plain http before connecting", async () => {
    await expect(guardedGet("http://skills.example.com/index.json", { maxBytes: 1000 })).rejects.toThrow("isn't an https:// address");
  });
});
