import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { chooseModel } from "@/lib/models/model-choice";
import { encodeDeviceConnections, externalModelId, normalizeConnection } from "@/lib/models/providers";

import { transition, type DeviceKeysState } from "./device-keys";

const conn = normalizeConnection({ kind: "anthropic", key: "sk-ant-0123456789" });
const search = { kind: "tavily", key: "tvly-abc" };

/** The window's Local Storage, which Electron writes to disk as plain text. */
function storage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    map: m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

/** The main process's side (desktop/src/code/agent-host.ts): what it keeps, and whether a keychain encrypts it. */
function mainProcess(keychain: boolean, kept: { providers: string | null; search: string | null } = { providers: null, search: null }) {
  const main = { keychain, kept: { ...kept } };
  const call = vi.fn(async (channel: string, arg?: { value: string | null; search: string | null }) => {
    if (channel === "agent:providers-get") return { ok: true, value: { ...main.kept, keychain: main.keychain } };
    if (channel === "agent:providers") {
      main.kept = { providers: arg!.value, search: arg!.search };
      return { ok: true, value: true };
    }
    return { ok: false, error: "Unknown call." };
  });
  return { main, call };
}

async function load(window: object) {
  vi.stubGlobal("window", window);
  const keys = await import("./device-keys");
  const providers = await import("@/lib/models/device-providers");
  const searchStore = await import("@/lib/search/device-search");
  await keys.deviceKeysReady();
  return { providers, searchStore };
}

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe("This-device keys in NeuralGTR Desktop", () => {
  it("moves keys an earlier build left in Local Storage into the keychain, and clears the plain copies", async () => {
    const localStorage = storage({ "neuralgtr.providers.v1": JSON.stringify([conn]), "neuralgtr.search-backend.v1": JSON.stringify(search) });
    const { main, call } = mainProcess(true);
    const { providers, searchStore } = await load({ localStorage, neuralgtrDesktop: { call } });

    expect(providers.deviceConnections()).toEqual([conn]);
    expect(searchStore.deviceSearchBackend()).toEqual(search);
    expect(main.kept.providers).not.toBeNull();
    expect(main.kept.search).not.toBeNull();
    expect(localStorage.map.size).toBe(0);
  });

  it("keep the chat's model while they are read and while its server is off, until its connection is removed", async () => {
    const id = externalModelId(conn.id, "claude-x");
    const { call } = mainProcess(true, { providers: encodeDeviceConnections([conn]), search: null });
    vi.stubGlobal("window", { localStorage: storage(), neuralgtrDesktop: { call } });
    const providers = await import("@/lib/models/device-providers");
    const served = [{ id: "qwen4-35b-a3b" }];
    const chosen = () => chooseModel(served, id, true, "chat", providers.keepsModel);

    expect(chosen()).toBe(id);
    await (await import("./device-keys")).deviceKeysReady();
    expect(chosen()).toBe(id);
    providers.setDeviceConnections([]);
    expect(chosen()).toBe("qwen4-35b-a3b");
  });

  it("saves changes to the keychain only", async () => {
    const localStorage = storage();
    const { main, call } = mainProcess(true);
    const { providers, searchStore } = await load({ localStorage, neuralgtrDesktop: { call } });

    providers.setDeviceConnections([conn]);
    searchStore.setDeviceSearchBackend(search as never);
    expect(localStorage.map.size).toBe(0);
    expect(main.kept).toEqual({ providers: expect.any(String), search: expect.any(String) });
    expect(providers.deviceConnections()).toEqual([conn]);

    providers.setDeviceConnections([]);
    expect(main.kept.providers).toBeNull();
  });

  it("keeps what the keychain has over an older plain copy, which goes", async () => {
    const localStorage = storage({ "neuralgtr.providers.v1": JSON.stringify([{ ...conn, key: "sk-ant-old-000000" }]) });
    const { call } = mainProcess(true, { providers: encodeDeviceConnections([conn]), search: null });
    const { providers } = await load({ localStorage, neuralgtrDesktop: { call } });
    expect(providers.deviceConnections()).toEqual([conn]);
    expect(localStorage.map.size).toBe(0);
  });

  it("without a keychain, keeps them in Local Storage as a browser does", async () => {
    const localStorage = storage({ "neuralgtr.providers.v1": JSON.stringify([conn]) });
    const { main, call } = mainProcess(false);
    const { providers } = await load({ localStorage, neuralgtrDesktop: { call } });

    expect(providers.deviceConnections()).toEqual([conn]);
    providers.setDeviceConnections([]);
    expect(localStorage.map.get("neuralgtr.providers.v1")).toBe("[]");
    expect(main.kept.providers).toBeNull();
  });

  it("in a browser, uses its storage and never calls a main process", async () => {
    const localStorage = storage();
    const { providers } = await load({ localStorage });
    providers.setDeviceConnections([conn]);
    expect(JSON.parse(localStorage.map.get("neuralgtr.providers.v1")!)).toEqual([conn]);
    expect(providers.deviceConnections()).toEqual([conn]);
  });

  it("reads nothing while loading, so nothing read then can overwrite the keychain", async () => {
    let answer!: () => void;
    const { main, call } = mainProcess(true, { providers: "kept", search: null });
    const slow = vi.fn((channel: string, arg?: never) =>
      channel === "agent:providers-get" ? new Promise((r) => (answer = () => r(call(channel)))) : call(channel, arg),
    );
    vi.stubGlobal("window", { localStorage: storage(), neuralgtrDesktop: { call: slow } });
    const keys = await import("./device-keys");
    expect(keys.deviceKey("providers")).toBeNull();
    const ready = keys.deviceKeysReady();
    answer();
    await ready;
    expect(keys.deviceKey("providers")).toBe("kept");
    expect(main.kept.providers).toBe("kept");
  });
});

describe("the keys' states", () => {
  const keys = { providers: "p", search: null };
  it.each<[string, DeviceKeysState, Parameters<typeof transition>[1], DeviceKeysState | "same"]>([
    ["loaded with a keychain", { status: "loading" }, { type: "loaded", keychain: true, keys }, { status: "keychain", keys }],
    ["loaded without one", { status: "loading" }, { type: "loaded", keychain: false, keys }, { status: "local" }],
    ["the main process didn't answer", { status: "loading" }, { type: "failed" }, { status: "local" }],
    ["a late load", { status: "keychain", keys }, { type: "loaded", keychain: false, keys }, "same"],
    ["a set in browser storage", { status: "local" }, { type: "set", name: "providers", value: "x" }, "same"],
    ["an unchanged set", { status: "keychain", keys }, { type: "set", name: "providers", value: "p" }, "same"],
    ["a set", { status: "keychain", keys }, { type: "set", name: "search", value: "s" }, { status: "keychain", keys: { providers: "p", search: "s" } }],
  ])("%s", (_name, from, event, to) => {
    const next = transition(from, event);
    if (to === "same") expect(next).toBe(from);
    else expect(next).toEqual(to);
  });
});
