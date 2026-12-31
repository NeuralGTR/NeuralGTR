import { describe, expect, it } from "vitest";

import { proxyFromResolved } from "./network.js";

// The settings themselves are the web module's (web/src/lib/network/corporate.test.ts).
describe("the system's proxy", () => {
  it.each([
    ["PROXY proxy.corp:8080; DIRECT", "http://proxy.corp:8080"],
    ["HTTPS secure.corp:443", "https://secure.corp:443"],
    ["DIRECT", null],
    ["SOCKS5 s.corp:1080", null],
    ["", null],
  ])("the OS's answer %j becomes %j for Node", (answer, want) => {
    expect(proxyFromResolved(answer)).toBe(want);
  });
});
