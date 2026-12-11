import { afterEach, describe, expect, it, vi } from "vitest";

import { relayFor } from "./computers";

/** The extension's own storage and host permissions, as Chrome answers them. */
function chromeWith(server: string, allowed: string[]) {
  vi.stubGlobal("chrome", {
    storage: { local: { get: async () => ({ server }) } },
    permissions: { contains: async ({ origins }: { origins: string[] }) => origins.every((o) => allowed.includes(o)) },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("the relay the extension uses for a computer", () => {
  it.each([
    // [server set, sites Chrome lets it reach, the link's site, relay]
    ["https://n.example", ["https://n.example/*"], null, "https://n.example"],
    ["https://n.example", ["https://n.example/*"], "https://n.example", "https://n.example"],
    ["https://n.example", ["https://n.example/*", "https://other.example/*"], "https://other.example", "https://other.example"],
    ["http://localhost:3000", ["http://localhost:3000/*"], null, "http://localhost:3000"],
  ])("server %s, allowed %j, link at %s: %s", async (server, allowed, site, relay) => {
    chromeWith(server, allowed);
    expect(await relayFor(site)).toBe(relay);
  });

  it.each([
    // a site Chrome hasn't let it reach
    ["https://n.example", ["https://n.example/*"], "https://other.example"],
    // its own server before the person allowed it
    ["https://n.example", [], null],
    // a relay must be https, or on this computer (relayOrigin)
    ["http://192.168.1.4:3000", ["http://192.168.1.4:3000/*"], null],
    ["https://n.example", ["https://n.example/*", "http://other.example/*"], "http://other.example"],
  ])("refuses: server %s, allowed %j, link at %s", async (server, allowed, site) => {
    chromeWith(server, allowed);
    expect(await relayFor(site)).toBeNull();
  });
});
