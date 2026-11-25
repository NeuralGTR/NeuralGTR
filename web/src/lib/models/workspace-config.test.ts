import { describe, expect, it } from "vitest";

import { exportConfig, parseConfig } from "./workspace-config";

const conn = { id: "abc123", kind: "openai" as const, label: "Work", baseUrl: "https://api.openai.com/v1", models: ["gpt-x"], key: "sk-secret-123456", headers: { "X-Team": "a" } };
const settings = { helperModel: "ext:abc123:gpt-x", modelOptions: { "ext:abc123:gpt-x": { alias: "Fast" } } };

describe("model setup file", () => {
  it("leaves keys and header values out unless asked", () => {
    const text = exportConfig([conn], settings, false);
    expect(text).not.toContain("sk-secret");
    expect(text).not.toContain("X-Team");
    const back = parseConfig(text);
    expect(back.providers[0]).toMatchObject({ id: "abc123", label: "Work", key: "" });
    expect(back.helperModel).toBe(settings.helperModel);
    expect(back.modelOptions).toEqual(settings.modelOptions);
  });
  it("keeps them when asked", () => {
    const back = parseConfig(exportConfig([conn], settings, true));
    expect(back.providers[0]).toMatchObject({ key: "sk-secret-123456", headers: { "X-Team": "a" } });
  });
  it("rejects other files and reports bad providers", () => {
    expect(() => parseConfig("{}")).toThrow(/setup file/);
    expect(() => parseConfig("nope")).toThrow(/JSON/);
    const back = parseConfig(JSON.stringify({ format: "neuralgtr.config/1", providers: [{ kind: "custom", label: "Mine", baseUrl: "ftp://x" }] }));
    expect(back.providers).toEqual([]);
    expect(back.skipped[0]).toMatch(/^Mine:/);
  });
});
