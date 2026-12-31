import { afterEach, describe, expect, it, vi } from "vitest";

import { localConnectionId } from "./local-label";
import { firstRunMissing, firstRunPick, localGone, localModelOf, localToLoad, startLocalModel, takeStartedModel, withLocalConnections, type FoundModel, type LocalModel, type LocalStatus, type Suggestion } from "./local-models";
import { decodeDeviceConnections, encodeDeviceConnections, externalModelId, normalizeConnection, type DeviceConnection } from "./providers";

const model = (id: string, running: LocalModel["running"]): LocalModel => ({
  id,
  name: id,
  path: `/m/${id}.gguf`,
  size: 1,
  managed: true,
  engine: "llama",
  context: 32_768,
  offered: true,
  jobs: ["chat"],
  drafts: "repeats",
  images: null,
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

  const gateway = { url: "http://127.0.0.1:5000/v1", key: "secret" };
  it("offers every model that should run here through the gateway, loaded or not, and keeps other connections", () => {
    const models = [model("a", { ready: true }), model("b", null), { ...model("big", null), offered: false }];
    const list = withLocalConnections([openai], { models, gateway }, "darwin");
    expect(list[0]).toBe(openai);
    expect(list.slice(1).map((c) => [c.label, c.baseUrl, c.key, c.models, c.context])).toEqual([
      ["This Mac: a", gateway.url, "secret", ["a"], 32_768],
      ["This Mac: b", gateway.url, "secret", ["b"], 32_768],
    ]);
    // It passes the same check every saved connection does, its context kept.
    expect(normalizeConnection(list[1], { requireKey: false })).toMatchObject({ context: 32_768 });
    // The app restarted: the same connections, at the new address.
    const again = withLocalConnections(list, { models, gateway: { url: "http://127.0.0.1:6000/v1", key: "new" } }, "darwin");
    expect(again.map((c) => c.id)).toEqual(list.map((c) => c.id));
    expect(again[1]).toMatchObject({ baseUrl: "http://127.0.0.1:6000/v1", key: "new" });
  });

  it("is the same list once saved and read back, so nothing looks changed", () => {
    const status = { models: [model("a", { ready: true }), model("b", null)], gateway };
    const saved = decodeDeviceConnections(encodeDeviceConnections(withLocalConnections([normalizeConnection(openai, { requireKey: false })], status, "darwin")));
    expect(JSON.stringify(withLocalConnections(saved, status, "darwin"))).toBe(JSON.stringify(saved));
  });

  it("removes connections of models that were deleted", () => {
    const list = withLocalConnections([openai], { models: [model("gone", null)], gateway }, "darwin");
    expect(withLocalConnections(list, { models: [], gateway }, "darwin")).toEqual([openai]);
  });

  it("sends the user's ten connections and the local ones in one request", () => {
    const own = Array.from({ length: 10 }, (_, i): DeviceConnection => ({ ...openai, id: `own00${i}` }));
    const models = Array.from({ length: 30 }, (_, i) => model(`m${i}`, null));
    const list = withLocalConnections(own, { models, gateway: { ...gateway, key: "k".repeat(43) } }, "darwin");
    const header = encodeDeviceConnections(list);
    expect(header.length).toBeLessThan(14_000); // Node refuses a request with more than 16 KB of headers.
    expect(decodeDeviceConnections(header).map((c) => c.id)).toEqual(list.map((c) => c.id));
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
  const sug = (repo: string, top: boolean): Suggestion => ({ repo, name: repo, quant: "Q4_K_M", size: 5e9, fit: fit("fits"), recommended: true, score: null, top, rank: top ? 2 : 1, added: "2026-12-10" });
  const status = (over: Partial<LocalStatus>): LocalStatus => ({
    server: "/app/llama/llama-server",
    hardware: { platform: "darwin", arch: "arm64", memory: 16e9, cpus: 8, gpu: null, freeDisk: null },
    gateway: null,
    models: [],
    found: [],
    mlx: { available: true, installed: false, outdated: false },
    engines: null,
    cache: { gb: 0, size: 0 }, settings: { idleMinutes: 30, loadWhen: "open", loadIn: "both", context: 0, speakWith: null, speakVoice: null, listenWith: null },
    folder: { path: "/models", custom: false },
    suggestions: [sug("small", false), sug("best", true)],
    better: null,
    catalogUpdated: "2026-12-20",
    download: { status: "idle" },
    ...over,
  });
  const other = (id: string, size: number, level: "fits" | "too-big"): FoundModel => ({ id, name: id, size, app: "Ollama", engine: "llama", chats: true, fit: fit(level) });
  const big = { ...model("big", null), fit: fit("too-big") };

  it.each<[string, LocalStatus | null, ReturnType<typeof firstRunPick>]>([
    ["gets the top pick when nothing is here", status({}), { kind: "get", repo: "best", name: "best", size: 5e9 }],
    ["starts a model that is already here, one that fits first", status({ models: [big, model("ok", null)] }), { kind: "start", id: "ok", name: "ok" }],
    ["gets the top pick when the model here may not fit", status({ models: [big] }), { kind: "get", repo: "best", name: "best", size: 5e9 }],
    [
      "uses the largest model Ollama or LM Studio has that fits, with no download",
      status({ found: [other("small", 1e9, "fits"), other("large", 5e9, "fits"), other("huge", 40e9, "too-big"), { ...other("apple", 6e9, "fits"), engine: "mlx" }] }),
      { kind: "use", found: "large", name: "large" },
    ],
    ["passes over what another app has only for search", status({ found: [{ ...other("embeds", 1e9, "fits"), chats: false }] }), { kind: "get", repo: "best", name: "best", size: 5e9 }],
    ["never starts one that only speaks or transcribes", status({ models: [{ ...model("voice", null), offered: false }] }), { kind: "get", repo: "best", name: "best", size: 5e9 }],
    ["does nothing without llama-server", status({ server: null }), null],
    ["does nothing while a download runs", status({ download: { status: "preparing", id: 1, label: "x" } }), null],
    ["does nothing when no model fits", status({ suggestions: [sug("small", false)] }), null],
    ["does nothing outside the desktop app", null, null],
  ])("%s", (_name, s, want) => expect(firstRunPick(s)).toEqual(want));

  const short = { ...sug("best", false), fit: { ...fit("fits"), diskShort: true } };
  it.each<[string, LocalStatus | null, ReturnType<typeof firstRunMissing>]>([
    ["nothing while there is a pick", status({}), null],
    ["memory", status({ suggestions: [{ ...sug("small", false), fit: fit("too-big") }] }), "memory"],
    ["disk, when only that is short", status({ suggestions: [short] }), "disk"],
    ["nothing while a download runs", status({ suggestions: [short], download: { status: "preparing", id: 1, label: "x" } }), null],
    ["nothing before anything is known", null, null],
  ])("says what is missing: %s", (_name, s, want) => expect(firstRunMissing(s)).toBe(want));
});

describe("the chosen local model", () => {
  // The chat's id of a local model, as the picker lists it once it runs.
  const chatId = (id: string) => externalModelId(localConnectionId(id), id);
  const status = (models: LocalModel[]) => ({ models }) as LocalStatus;

  it("knows a local model's chat id, and no other model's", () => {
    expect(localModelOf(chatId("lfm2.5-24b-uncensored"))).toBe("lfm2.5-24b-uncensored");
    expect(localModelOf("ext:abc123:gpt-x")).toBeNull();
    expect(localModelOf(externalModelId("localzzzzz", "other"))).toBeNull();
    expect(localModelOf("qwen4-35b")).toBeNull();
  });

  it.each<[string, LocalModel[], string, { gone: boolean; load: string | null }]>([
    ["loads it ahead of the first message", [model("a", null)], chatId("a"), { gone: false, load: "a" }],
    ["leaves it alone while it is loaded", [model("a", { ready: true })], chatId("a"), { gone: false, load: null }],
    ["never loads one that may not fit on its own", [{ ...model("a", null), offered: false }], chatId("a"), { gone: false, load: null }],
    ["lets the chat pick another when it was deleted", [model("b", null)], chatId("a"), { gone: true, load: null }],
    ["leaves other models alone", [model("a", null)], "qwen4-35b", { gone: false, load: null }],
  ])("%s", (_name, models, chosen, want) => expect({ gone: localGone(status(models), chosen), load: localToLoad(status(models), chosen) }).toEqual(want));
});
