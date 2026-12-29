import { describe, expect, it } from "vitest";

import {
  ConnectionError,
  decodeDeviceConnections,
  encodeDeviceConnections,
  externalModelId,
  keyHint,
  modelName,
  normalizeConnection,
  normalizeHeaders,
  parseExternalId,
  PROVIDERS,
} from "./providers";

describe("external model ids", () => {
  it("round-trips, keeping colons inside the model id", () => {
    const id = externalModelId("abc123", "meta/llama:70b");
    expect(id).toBe("ext:abc123:meta/llama:70b");
    expect(parseExternalId(id)).toEqual({ connectionId: "abc123", model: "meta/llama:70b" });
    expect(modelName(id)).toBe("meta/llama:70b");
  });
  it("leaves our own models alone", () => {
    expect(parseExternalId("gtr-1-9b-ft-chat")).toBeNull();
    expect(parseExternalId("ext:abc123:")).toBeNull();
    expect(modelName("gtr-1-mini-chat")).toBe("gtr-1-mini-chat");
  });
});

describe("normalizeConnection", () => {
  it("fills preset addresses and ignores a typed one for fixed providers", () => {
    const c = normalizeConnection({ kind: "openai", baseUrl: "https://evil.example", key: "sk-1234567890" });
    expect(c.baseUrl).toBe(PROVIDERS.openai.baseUrl);
    expect(c.label).toBe("OpenAI");
    expect(c.id).toMatch(/^[a-z0-9]{6,20}$/);
  });
  it("checks custom addresses and keys", () => {
    expect(() => normalizeConnection({ kind: "custom", baseUrl: "ftp://x" })).toThrow(ConnectionError);
    expect(() => normalizeConnection({ kind: "custom", baseUrl: "https://u:p@x.io/v1" })).toThrow(/key field/);
    expect(() => normalizeConnection({ kind: "custom", baseUrl: "https://x.io/v1?a=1" })).toThrow(/\?/);
    expect(() => normalizeConnection({ kind: "openai", key: "" })).toThrow(/API key/);
    expect(() => normalizeConnection({ kind: "openai", key: "has space" })).toThrow(ConnectionError);
    const c = normalizeConnection({ kind: "custom", baseUrl: "http://localhost:11434/v1/", models: "a, b\na" });
    expect(c.baseUrl).toBe("http://localhost:11434/v1");
    expect(c.models).toEqual(["a", "b"]);
  });
  it("offers Ollama as a local preset without a key", () => {
    const c = normalizeConnection({ kind: "ollama" });
    expect(c.label).toBe("Ollama");
    expect(c.baseUrl).toBe(PROVIDERS.ollama.baseUrl);
    expect(c.key).toBe("");
    // A local server may run on another port or host, so the address stays editable.
    const moved = normalizeConnection({ kind: "ollama", baseUrl: "http://192.168.1.20:11434/v1/" });
    expect(moved.baseUrl).toBe("http://192.168.1.20:11434/v1");
    expect(() => normalizeConnection({ kind: "ollama", baseUrl: "file:///tmp/x" })).toThrow(ConnectionError);
  });
  it("offers LM Studio as a local preset without a key", () => {
    const c = normalizeConnection({ kind: "lmstudio" });
    expect(c.label).toBe("LM Studio");
    expect(c.baseUrl).toBe(PROVIDERS.lmstudio.baseUrl);
    expect(c.key).toBe("");
    // A local server may run on another port or host, so the address stays editable.
    const moved = normalizeConnection({ kind: "lmstudio", baseUrl: "http://192.168.1.20:1234/v1/" });
    expect(moved.baseUrl).toBe("http://192.168.1.20:1234/v1");
    expect(() => normalizeConnection({ kind: "lmstudio", baseUrl: "file:///tmp/x" })).toThrow(ConnectionError);
  });
  it("takes extra headers and refuses ones we set ourselves", () => {
    expect(normalizeHeaders("OpenAI-Organization: org-1\nX-Team:  blue ")).toEqual({ "OpenAI-Organization": "org-1", "X-Team": "blue" });
    expect(() => normalizeHeaders("Host: other.example")).toThrow(/set by NeuralGTR/);
    expect(() => normalizeHeaders("no colon here")).toThrow(/Name: value/);
    expect(() => normalizeHeaders({ "Bad Name": "x" })).toThrow(/valid header name/);
    expect(() => normalizeHeaders({ "X-A": "a\r\nInjected: 1" })).toThrow(/isn't valid/);
  });
});

describe("device header", () => {
  it("round-trips connections and drops bad entries", () => {
    const good = { ...normalizeConnection({ kind: "anthropic", key: "sk-ant-0123456789" }), headers: {} };
    const header = encodeDeviceConnections([good]);
    expect(header).not.toMatch(/[+/=]/);
    expect(decodeDeviceConnections(header)).toEqual([good]);
    const mixed = encodeDeviceConnections([good, { kind: "nope" } as never]);
    expect(decodeDeviceConnections(mixed)).toHaveLength(1);
    expect(decodeDeviceConnections("%%%")).toEqual([]);
    expect(decodeDeviceConnections("a".repeat(40_000))).toEqual([]);
  });
  it("shows only the end of long keys", () => {
    expect(keyHint("sk-abcdef123456")).toBe("3456");
    expect(keyHint("short")).toBe("");
  });
});
