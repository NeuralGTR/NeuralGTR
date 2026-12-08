import { afterEach, describe, expect, it, vi } from "vitest";

import { chosenLocal, firstRunPick, localConnectionId, localModelOf, startLocalModel, takeStartedModel, withLocalConnections, type LocalModel, type LocalStatus, type Suggestion } from "./local-models";
import { externalModelId, normalizeConnection, type DeviceConnection } from "./providers";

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

describe("a started local model becomes the model", () => {
  const listed = (modelId: string) => ({ id: `ext:${modelId}`, provider: { id: localConnectionId(modelId) } });
  const bridge = (answer: { ok: true; value: unknown } | { ok: false; error: string }) =>
    vi.stubGlobal("window", { neuralgtrDesktop: { platform: "darwin", call: async () => answer, on: () => () => {} } });
  afterEach(() => vi.unstubAllGlobals());

  it("is picked once it runs and joins the list, then only once", async () => {
    bridge({ ok: true, value: null });
    await startLocalModel("qwen-q4");
    expect(takeStartedModel([])).toBeNull(); // still loading: not in the list yet
    expect(takeStartedModel([{ id: "hosted" }, listed("qwen-q4")])).toBe("ext:qwen-q4");
    expect(takeStartedModel([listed("qwen-q4")])).toBeNull();
  });

  it("is not picked when the start failed", async () => {
    bridge({ ok: false, error: "no llama-server" });
    await expect(startLocalModel("qwen-q4")).rejects.toThrow("no llama-server");
    expect(takeStartedModel([listed("qwen-q4")])).toBeNull();
  });
});

describe("the first run's one click", () => {
  const fit = (level: "fits" | "tight" | "too-big") => ({ level, need: 2, memory: 16, gpu: true, diskShort: false });
  const sug = (repo: string, top: boolean): Suggestion => ({ repo, name: repo, quant: "Q4_K_M", size: 5e9, fit: fit("fits"), recommended: true, top });
  const status = (over: Partial<LocalStatus>): LocalStatus => ({
    server: "/app/llama/llama-server",
    hardware: { platform: "darwin", arch: "arm64", memory: 16e9, cpus: 8, gpu: null, freeDisk: null },
    models: [],
    suggestions: [sug("small", false), sug("best", true)],
    download: { status: "idle" },
    ...over,
  });
  const big = { ...model("big", null), fit: fit("too-big") };

  it.each<[string, LocalStatus | null, ReturnType<typeof firstRunPick>]>([
    ["gets the top pick when nothing is here", status({}), { kind: "get", repo: "best", name: "best", size: 5e9 }],
    ["starts a model that is already here, one that fits first", status({ models: [big, model("ok", null)] }), { kind: "start", id: "ok", name: "ok" }],
    ["gets the top pick when the model here may not fit", status({ models: [big] }), { kind: "get", repo: "best", name: "best", size: 5e9 }],
    ["does nothing without llama-server", status({ server: null }), null],
    ["does nothing while a download runs", status({ download: { status: "preparing", id: 1, label: "x" } }), null],
    ["does nothing when no model fits", status({ suggestions: [sug("small", false)] }), null],
    ["does nothing outside the desktop app", null, null],
  ])("%s", (_name, s, want) => expect(firstRunPick(s)).toEqual(want));
});

describe("the chosen local model", () => {
  // The chat's id of a local model, as the picker lists it once it runs.
  const chatId = (id: string) => externalModelId(localConnectionId(id), id);
  const status = (models: LocalModel[]): LocalStatus => ({
    server: "/app/llama/llama-server",
    hardware: { platform: "darwin", arch: "arm64", memory: 16e9, cpus: 8, gpu: null, freeDisk: null },
    models,
    suggestions: [],
    download: { status: "idle" },
  });
  const ready = { port: 5000, ready: true, url: "http://127.0.0.1:5000/v1" };

  it("knows a local model's chat id, and no other model's", () => {
    expect(localModelOf(chatId("lfm2.5-24b-uncensored"))).toBe("lfm2.5-24b-uncensored");
    expect(localModelOf("ext:abc123:gpt-x")).toBeNull();
    expect(localModelOf(externalModelId("localzzzzz", "other"))).toBeNull();
    expect(localModelOf("qwen4-35b")).toBeNull();
  });

  it.each<[string, LocalModel[], string, ReturnType<typeof chosenLocal>]>([
    ["starts it again when it stopped", [model("a", null)], chatId("a"), { action: "start", id: "a" }],
    ["leaves it alone while it runs", [model("a", ready)], chatId("a"), null],
    ["lets the chat pick another when it was deleted", [model("b", null)], chatId("a"), { action: "gone" }],
    ["leaves other models alone", [model("a", null)], "qwen4-35b", null],
  ])("%s", (_name, models, chosen, want) => expect(chosenLocal(status(models), chosen)).toEqual(want));
});
