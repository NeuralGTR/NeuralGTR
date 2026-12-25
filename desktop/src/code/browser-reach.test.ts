import { describe, expect, it } from "vitest";

import { reachOfNamed } from "./browser-reach.js";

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
