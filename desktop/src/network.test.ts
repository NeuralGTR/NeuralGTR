import { describe, expect, it } from "vitest";

import * as web from "../../web/src/lib/network/corporate";
import { NetworkError, chromiumProxy, networkEnv, parseNetworkSettings, proxyFromResolved, type NetworkSettings } from "./network.js";

// The main process keeps its own copy of the web module's rules (it can't import the web app's code); this table
// holds both to the same answers, so the app, the bundled server, the agent host and ngtr read one file one way.
const files: [string, unknown, Record<string, string>][] = [
  ["nothing", null, {}],
  ["a bare host:port", { proxy: "proxy.corp:8080" }, {}],
  ["the environment wins", { proxy: "http://a:1", noProxy: ["x"] }, { NEURALGTR_PROXY: "none", NEURALGTR_NO_PROXY: "a.corp, .b.corp" }],
  ["system store off", { systemCa: false }, {}],
  ["system store off from the environment", { systemCa: true }, { NEURALGTR_SYSTEM_CA: "0" }],
  ["CA files as a list", { caFiles: ["/a.pem", "/b.pem"] }, {}],
  ["PKCS#12 with a passphrase", { clientCert: { pfx: "/c.p12", passphrase: "p" } }, {}],
  ["PEM pair from the environment", null, { NEURALGTR_CLIENT_CERT: "/c.pem", NEURALGTR_CLIENT_KEY: "/k.pem" }],
  ["a SOCKS proxy", { proxy: "socks5://p:1080" }, {}],
  ["a cert without its key", { clientCert: { cert: "/c.pem" } }, {}],
  ["pfx and PEM together", { clientCert: { pfx: "/c.p12", cert: "/c.pem", key: "/k.pem" } }, {}],
];

const outcome = (parse: (f: unknown, e: Record<string, string>) => unknown, f: unknown, e: Record<string, string>) => {
  try {
    return parse(f, e);
  } catch (err) {
    return { refused: (err as Error).constructor.name };
  }
};

describe("network settings in the main process", () => {
  it.each(files)("reads %s the same as the web module", (_name, file, env) => {
    expect(outcome(parseNetworkSettings, file, env)).toEqual(outcome(web.parseNetworkSettings, file, env));
  });

  it("refusals are NetworkErrors", () => {
    expect(() => parseNetworkSettings({ proxy: "socks5://p:1080" }, {})).toThrow(NetworkError);
  });

  it("hands child processes variables the web module reads back unchanged", () => {
    const s: NetworkSettings = { proxy: "http://u:p@proxy:3128", noProxy: [".corp"], caFiles: ["/a.pem"], systemCa: false, clientCert: { cert: "/c.pem", key: "/k.pem", passphrase: "x" } };
    expect(web.parseNetworkSettings(null, networkEnv(s))).toEqual(s);
  });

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
