import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetDatabaseForTests } from "@/lib/server/accounts/db";
import { createUser } from "@/lib/server/accounts/store";
import { resetKeyForTests } from "@/lib/server/sharing/crypto";
import { pull, pullTexts, push, resetSyncKeysForTests } from "@/lib/server/sync/store";
import { clearSyncedLocalData, detectChanges, emptyState, loadSyncState, markPushed, mergeRemote, pushBatches, saveSyncState, type LocalData } from "@/lib/sync/client";
import { DEFAULT_SETTINGS } from "@/lib/chat/conversation-store";
import type { KnowledgeBase } from "@/types/chat";

import { loadKnowledge, saveKnowledge } from "./knowledge";
import { syncTexts } from "./sync";

/** Two devices of one account: each with its own texts and localStorage, both talking to the real sync store. */
const here = vi.hoisted(() => ({ texts: new Map<string, string>() }));
vi.mock("./store", () => ({
  getText: async (id: string) => here.texts.get(id) ?? null,
  putText: async (id: string, text: string) => void here.texts.set(id, text),
  textIds: async () => new Set(here.texts.keys()),
}));

interface Device {
  texts: Map<string, string>;
  storage: Map<string, string>;
}
const device = (): Device => ({ texts: new Map(), storage: new Map() });
function use(d: Device) {
  here.texts = d.texts;
  vi.stubGlobal("window", {
    localStorage: { getItem: (k: string) => d.storage.get(k) ?? null, setItem: (k: string, v: string) => void d.storage.set(k, v), removeItem: (k: string) => void d.storage.delete(k) },
  });
}

const base = (ids: string[], extra: Partial<KnowledgeBase> = {}): KnowledgeBase => ({
  id: "k1",
  name: "Contracts",
  sources: ids.map((id) => ({ id, name: `${id}.pdf`, kind: "file", chars: 3, addedAt: 1 })),
  createdAt: 1,
  sync: true,
  ...extra,
});

let user = "";
let requests: string[] = [];
beforeEach(async () => {
  await resetDatabaseForTests();
  resetKeyForTests();
  resetSyncKeysForTests();
  user = (await createUser({ email: "ana@x.io", name: "Ana", password: "correct horse battery" }, { ip: "127.0.0.1", userAgent: "vitest" })).id;
  requests = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    const url = new URL(path, "http://localhost");
    requests.push(init.method ?? "GET");
    if (init.method === "POST") return Response.json(await push(user, (JSON.parse(String(init.body)) as { changes: unknown }).changes));
    return Response.json(await pullTexts(user, url.searchParams.get("texts")!.split(",")));
  });
});

describe("knowledge texts in the account (docs/product/sync.md#knowledge-bases)", () => {
  it("go up once and come down on the other device once", async () => {
    const [a, b] = [device(), device()];
    a.texts.set("t1", "one").set("t2", "two");
    use(a);
    expect(await syncTexts(user, [base(["t1", "t2"])])).toEqual({ missing: 0 });
    expect(requests).toEqual(["POST"]);
    await syncTexts(user, [base(["t1", "t2"])]);
    expect(requests).toEqual(["POST"]);
    use(b);
    expect(await syncTexts(user, [base(["t1", "t2"])])).toEqual({ missing: 0 });
    expect(Object.fromEntries(b.texts)).toEqual({ t1: "one", t2: "two" });
    await syncTexts(user, [base(["t1", "t2"])]);
    expect(requests).toEqual(["POST", "GET"]);
  });

  it("sends nothing of a base kept on this device", async () => {
    const a = device();
    a.texts.set("t1", "private");
    use(a);
    await syncTexts(user, [base(["t1"], { sync: false })]);
    expect(requests).toEqual([]);
  });

  it("deletes the account's texts when a document goes or its base leaves the account, and keeps this device's", async () => {
    const a = device();
    a.texts.set("t1", "one").set("t2", "two");
    use(a);
    await syncTexts(user, [base(["t1", "t2"])]);
    await syncTexts(user, [base(["t2"])]);
    expect((await pullTexts(user, ["t1", "t2"])).texts.map((t) => t.id)).toEqual(["t2"]);
    await syncTexts(user, [base(["t2"], { sync: false })]);
    expect((await pullTexts(user, ["t2"])).texts).toEqual([]);
    expect(a.texts.get("t2")).toBe("two");
  });

  it("says what another device hasn't sent yet", async () => {
    use(device());
    expect(await syncTexts(user, [base(["t1"])])).toEqual({ missing: 1 });
  });
});

describe("the bases themselves", () => {
  const data = (knowledge: KnowledgeBase[]): LocalData => ({ conversations: [], projects: [], memories: [], settings: DEFAULT_SETTINGS, codeSessions: [], knowledge });

  it("sync only where they are kept in the account, and turning that off leaves this device's copy", () => {
    use(device());
    let s = detectChanges(emptyState(user), data([base([]), base([], { id: "k2", sync: false })]), 5);
    expect(Object.keys(s.pending)).toContain("knowledge:k1");
    expect(Object.keys(s.pending)).not.toContain("knowledge:k2");
    s = markPushed(s, pushBatches(s, data([base([])])).batches.flat());
    const off = data([base([], { sync: false })]);
    s = detectChanges(s, off, 9);
    expect(s.pending["knowledge:k1"]).toEqual({ h: "", stamp: 9 });
    const gone = [{ kind: "knowledge" as const, id: "k1", stamp: 10, deleted: true }];
    expect(mergeRemote(off, s, gone).data.knowledge).toHaveLength(1);
    expect(mergeRemote(data([base([])]), emptyState(user), gone).data.knowledge).toEqual([]);
  });

  it("are read again from the start by a browser that last synced before it knew of them", async () => {
    use(device());
    await push(user, [{ kind: "knowledge", id: "k1", stamp: 1, data: base([]) }]);
    const { asks: _new, ...before } = { ...emptyState(user), rev: (await pull(user, 0)).rev };
    void _new;
    saveSyncState(before);
    expect((await pull(user, loadSyncState().rev, ["knowledge"])).items).toHaveLength(1);
    saveSyncState({ ...loadSyncState(), rev: 7 });
    expect(loadSyncState().rev).toBe(7);
  });

  it("leave with the account at sign-out, except those kept only here", () => {
    use(device());
    saveSyncState(emptyState(user));
    saveKnowledge([base([]), base([], { id: "k2", sync: false })]);
    expect(clearSyncedLocalData()).toBe(true);
    expect(loadKnowledge().map((b) => b.id)).toEqual(["k2"]);
  });
});
