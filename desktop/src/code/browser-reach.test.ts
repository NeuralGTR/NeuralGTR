import os from "node:os";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { reachOfAddress, reachOfNamed } from "./browser-reach.js";

describe("where an address leads from this computer", () => {
  const at = (address: string, bits: number, family: "IPv4" | "IPv6" = "IPv4") => ({ address, cidr: `${address}/${bits}`, family, netmask: "", mac: "", internal: false, scopeid: 0 }) as os.NetworkInterfaceInfo;
  beforeEach(() => void vi.spyOn(os, "networkInterfaces").mockReturnValue({ en0: [at("192.168.1.5", 24), at("2a01:db8:1:2::5", 64, "IPv6"), at("fe80::5", 64, "IPv6")], utun0: [at("100.64.0.7", 32)] }));
  afterEach(() => void vi.restoreAllMocks());

  it.each([
    // Its own ones are this computer, however private they are.
    ["192.168.1.5", "loopback"],
    ["::ffff:192.168.1.5", "loopback"],
    ["100.64.0.7", "loopback"],
    ["fe80::5", "loopback"],
    ["fe80::5%en0", "loopback"],
    ["2a01:db8:1:2::5", "loopback"],
    ["192.168.1.1", "private"],
    ["10.1.1.1", "private"],
    ["fe80::1%en0", "private"],
    ["2a01:db8:1:2::9", "private"],
    ["93.184.215.14", "public"],
    ["127.0.0.1", "loopback"],
    ["no address", "loopback"],
  ] as const)("%s is %s", async (ip, reach) => {
    expect(reachOfAddress(ip)).toBe(reach);
    // The same when a page's address is that number, or a name leads there.
    expect(await reachOfNamed(ip.includes(":") ? `[${ip}]` : ip, async () => [ip])).toBe(reach);
    expect(await reachOfNamed("site.example", async () => ["93.184.215.14", ip])).toBe(reach);
  });
});

describe("where a name leads", () => {
  it.each([
    // A near name can still be this computer, which no website reaches, not even as a page of its own.
    ["my-laptop.local", ["127.0.0.1"], "loopback"],
    ["my-laptop", ["192.168.1.5", "::1"], "loopback"],
    ["wiki.corp", ["10.1.1.1"], "private"],
    ["wiki.corp", ["93.184.215.14"], "private"],
    ["intranet", null, "private"],
    ["site.example", ["93.184.215.14"], "public"],
    ["site.example", ["93.184.215.14", "10.1.1.1"], "private"],
    ["site.example", null, "public"],
    ["localhost", ["93.184.215.14"], "loopback"],
    ["192.168.1.1", ["192.168.1.1"], "private"],
  ] as const)("%s at %j is %s", async (host, at, reach) => {
    const find = async () => (at ? [...at] : Promise.reject(new Error("no such name")));
    expect(await reachOfNamed(host, find)).toBe(reach);
  });
});
