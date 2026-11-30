import { describe, expect, it } from "vitest";

import { localConnectionId, withLocalConnections, type LocalModel } from "./local-models";
import { normalizeConnection, type DeviceConnection } from "./providers";

const model = (id: string, running: LocalModel["running"]): LocalModel => ({
  id,
  name: id,
  path: `/m/${id}.gguf`,
  size: 1,
  managed: true,
  fit: { level: "fits", need: 2, memory: 16, gpu: true, diskShort: false },
  running,
});
const openai: DeviceConnection = {
  id: "abc123",
  kind: "openai",
  label: "OpenAI",
  baseUrl: "https://api.openai.com/v1",
  models: [],
  key: "sk-x",
};

describe("local models", () => {
  it("makes ids the provider check accepts, the same every time", () => {
    const id = localConnectionId("qwen3-8b-q4");
    expect(id).toMatch(/^[a-z0-9]{6,20}$/);
    expect(localConnectionId("qwen3-8b-q4")).toBe(id);
    expect(localConnectionId("other")).not.toBe(id);
  });

  it("adds ready models, keeps other connections, drops stopped ones", () => {
    const running = model("a", {
      port: 5000,
      ready: true,
      url: "http://127.0.0.1:5000/v1",
    });
    const list = withLocalConnections([openai], [running, model("b", null)], "darwin");
    expect(list).toHaveLength(2);
    expect(list[0]).toBe(openai);
    expect(list[1]).toMatchObject({
      kind: "custom",
      label: "This Mac: a",
      baseUrl: "http://127.0.0.1:5000/v1",
      models: ["a"],
    });
    // The connection passes the same check every saved connection does.
    expect(() => normalizeConnection(list[1], { requireKey: false })).not.toThrow();
    // Stopped: gone; a model still starting isn't added yet.
    expect(withLocalConnections(list, [model("a", null)], "darwin")).toEqual([openai]);
    expect(withLocalConnections([openai], [model("a", { port: 1, ready: false, url: "" })], "linux")).toEqual([openai]);
  });

  it("removes connections of models that were deleted", () => {
    const stale: DeviceConnection = {
      id: localConnectionId("gone"),
      kind: "custom",
      label: "This Mac: gone",
      baseUrl: "http://127.0.0.1:1/v1",
      models: ["gone"],
      key: "",
    };
    expect(withLocalConnections([openai, stale], [], "darwin")).toEqual([openai]);
  });
});
