import { describe, expect, it } from "vitest";

import { chromiumProxy, proxyFromResolved } from "./network.js";

// The settings themselves are the web module's (web/src/lib/network/corporate.test.ts); these are Electron's parts.
describe("network settings in the main process", () => {
  it.each([
    ["system", { mode: "system" }],
    ["none", { mode: "direct" }],
    ["http://me:secret@proxy.corp:3128", { mode: "fixed_servers", proxyRules: "http://proxy.corp:3128", proxyBypassRules: "<local>,localhost,127.0.0.1,::1,.localhost,.corp" }],
  ] as const)("Chromium's proxy for %s, never with the password in the rule", (proxy, want) => {
    expect(chromiumProxy({ proxy, noProxy: [".corp"], caFiles: [], systemCa: true, clientCert: null })).toEqual(want);
  });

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
