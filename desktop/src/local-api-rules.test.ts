import { describe, expect, it } from "vitest";

import { OFF, changeFrom, check, originOf, serverSettings, settingsFrom, transition, type ApiSettings, type Asked } from "./local-api-rules";

const KEY = `ngtr-local-${"a".repeat(43)}`;
const ON: ApiSettings = { on: true, port: 11800, key: KEY, origins: ["https://app.example"] };
const ask = (o: Partial<Asked>): Asked => ({ method: "POST", url: "/v1/chat/completions", host: "127.0.0.1:11800", authorization: `Bearer ${KEY}`, ...o });

describe("who may call the local API", () => {
  it.each<[string, Partial<Asked>, string]>([
    ["a program with the key", {}, "forward"],
    ["the key as x-api-key, the Anthropic way", { authorization: undefined, apiKey: KEY, url: "/v1/messages?beta=true" }, "forward"],
    ["localhost and ::1 as the host", { host: "localhost:11800" }, "forward"],
    ["", { host: "[::1]:11800" }, "forward"],
    ["the model list", { method: "GET", url: "/v1/models" }, "models"],
    ["a page the user listed", { origin: "https://app.example" }, "forward"],
    ["that page's preflight, without the key", { method: "OPTIONS", origin: "https://app.example", authorization: undefined }, "preflight"],
    ["a wrong key", { authorization: `Bearer ${KEY.slice(0, -1)}b` }, "key"],
    ["no key", { authorization: undefined }, "key"],
    ["a key of another length", { authorization: "Bearer short" }, "key"],
    ["another site's page (CSRF)", { origin: "https://evil.example" }, "origin"],
    ["a page with no origin of its own", { origin: "null" }, "origin"],
    ["a preflight from another site", { method: "OPTIONS", origin: "https://evil.example" }, "origin"],
    ["a preflight from a program", { method: "OPTIONS" }, "method"],
    ["DNS rebinding: a loopback address under another name", { host: "evil.example:11800" }, "host"],
    ["another port in the Host", { host: "127.0.0.1:80" }, "host"],
    ["no Host", { host: undefined }, "host"],
    ["embeddings", { url: "/v1/embeddings" }, "forward"],
    ["speech, a transcript and a decision", { url: "/v1/audio/speech" }, "forward"],
    ["an endpoint of llama-server's we don't offer", { url: "/v1/realtime" }, "path"],
    ["llama-server's own pages", { method: "GET", url: "/props" }, "path"],
    ["GET on a POST path", { method: "GET" }, "method"],
  ])("%s", (_name, over, want) => {
    const v = check(ask(over), ON);
    expect(v.ok ? v.route : v.reason).toBe(want);
  });

  it("tells only a listed page it may read the answer", () => {
    expect(check(ask({ origin: "https://app.example" }), ON)).toMatchObject({ cors: "https://app.example" });
    expect(check(ask({}), ON)).toMatchObject({ cors: null });
  });

  it("has no key to match until one is made", () => {
    expect(check(ask({ authorization: "Bearer " }), { ...ON, key: "" })).toMatchObject({ ok: false, reason: "key" });
  });
});

describe("who may call the server on another address (ngtr models serve --allow-network)", () => {
  const NET: ApiSettings = { ...ON, host: "0.0.0.0" };
  it.each<[string, Partial<Asked>, string]>([
    ["a program with the key, by the server's name", { host: "models.example:11800" }, "forward"],
    ["by its address", { host: "192.168.1.5:11800" }, "forward"],
    ["by a loopback name, on the server itself", {}, "forward"],
    ["without the key", { host: "models.example:11800", authorization: undefined }, "key"],
    ["with a wrong key", { host: "models.example:11800", authorization: `Bearer ${KEY.slice(0, -1)}b` }, "key"],
    ["a page that isn't listed", { host: "models.example:11800", origin: "https://evil.example" }, "origin"],
    ["a listed page", { host: "models.example:11800", origin: "https://app.example" }, "forward"],
    ["no Host", { host: undefined }, "host"],
  ])("%s", (_name, over, want) => {
    const v = check(ask(over), NET);
    expect(v.ok ? v.route : v.reason).toBe(want);
  });

  it("keeps the loopback Host rule when the server listens on loopback", () => {
    expect(check(ask({ host: "evil.example:11800" }), { ...ON, host: "127.0.0.1" })).toMatchObject({ ok: false, reason: "host" });
    expect(check(ask({ host: "evil.example:11800" }), { ...ON, host: "::1" })).toMatchObject({ ok: false, reason: "host" });
  });
});

describe("the server's settings from its options", () => {
  const base = { host: "127.0.0.1", port: 11800, allowNetwork: false, origins: [] as string[], key: KEY };
  it.each<[string, Partial<typeof base>, ReturnType<typeof serverSettings>]>([
    ["loopback by default", {}, { on: true, port: 11800, key: KEY, origins: [], host: "127.0.0.1" }],
    ["::1 in brackets", { host: "[::1]" }, { on: true, port: 11800, key: KEY, origins: [], host: "::1" }],
    ["localhost", { host: "localhost" }, { on: true, port: 11800, key: KEY, origins: [], host: "localhost" }],
    ["every address with --allow-network", { host: "0.0.0.0", allowNetwork: true }, { on: true, port: 11800, key: KEY, origins: [], host: "0.0.0.0" }],
    ["listed origins, once each", { origins: ["https://a.example/", "https://a.example"] }, { on: true, port: 11800, key: KEY, origins: ["https://a.example"], host: "127.0.0.1" }],
    ["every address without --allow-network", { host: "0.0.0.0" }, { error: "network", value: "0.0.0.0" }],
    ["a LAN address without it", { host: "192.168.1.5" }, { error: "network", value: "192.168.1.5" }],
    ["IPv6 everywhere without it", { host: "::" }, { error: "network", value: "::" }],
    ["a name, which could resolve anywhere", { host: "models.example", allowNetwork: true }, { error: "host", value: "models.example" }],
    ["a privileged port", { port: 80 }, { error: "port" }],
    ["no key", { key: "" }, { error: "key" }],
    ["a key it didn't make", { key: "hunter2" }, { error: "key" }],
    ["a wildcard origin", { origins: ["*"] }, { error: "origin", value: "*" }],
  ])("%s", (_name, over, want) => expect(serverSettings({ ...base, ...over })).toEqual(want));
});

describe("the settings", () => {
  const FRESH: ApiSettings = { on: false, port: 11800, key: "", origins: [] };
  it.each<[unknown, ApiSettings]>([
    [null, FRESH],
    [{ on: true, port: 11800, key: "" }, FRESH],
    [{ on: true, port: 80, key: KEY, origins: ["https://a.example/path", "https://b.example", "https://b.example", 5] }, { on: true, port: 11800, key: KEY, origins: ["https://b.example"] }],
  ])("reads %j from disk", (input, want) => expect(settingsFrom(input)).toEqual(want));

  it.each<[unknown, ReturnType<typeof changeFrom>]>([
    [{ on: true }, { ...ON, on: true }],
    [{ port: 12000, origins: [" http://localhost:5173 ", ""] }, { ...ON, port: 12000, origins: ["http://localhost:5173"] }],
    [{ port: 1023 }, { error: "port" }],
    [{ port: "12000" }, { error: "port" }],
    [{ origins: ["https://ok.example", "*"] }, { error: "origin", value: "*" }],
    [{ origins: ["file:///x"] }, { error: "origin", value: "file:///x" }],
    [{ key: "ngtr-local-mine" }, ON],
  ])("takes the page's change %j", (input, want) => expect(changeFrom(input, ON)).toEqual(want));

  it.each([
    ["https://a.example", "https://a.example"],
    ["http://localhost:5173/", "http://localhost:5173"],
    ["https://user:pw@a.example", null],
    ["https://*.example", null],
    ["chrome-extension://abc", null],
    ["a.example", null],
  ])("origin %s", (text, want) => expect(originOf(text)).toBe(want));
});

describe("its lifecycle", () => {
  it("listens, fails on a taken port, and ignores a late answer from an older start", () => {
    let s = transition(OFF, { type: "start", attempt: 1, port: 11800 });
    s = transition(s, { type: "start", attempt: 2, port: 12000 });
    expect(transition(s, { type: "listening", attempt: 1 })).toBe(s);
    const failed = transition(s, { type: "failed", attempt: 2, code: "EADDRINUSE", detail: "in use" });
    expect(failed).toMatchObject({ status: "failed", port: 12000, error: "in-use" });
    expect(transition(transition(s, { type: "listening", attempt: 2 }), { type: "stop" })).toBe(OFF);
  });
});
