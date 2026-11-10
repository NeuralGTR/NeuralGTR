import { afterEach, describe, expect, it, vi } from "vitest";

import { loadConversations, saveConversations } from "./conversation-store";

describe("loadConversations", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("marks searches left running as stopped", () => {
    const chats = [
      {
        id: "c",
        title: "t",
        createdAt: 0,
        updatedAt: 0,
        messages: [
          { id: "a", role: "assistant", content: "", search: { status: "reading", sources: [] } },
          { id: "b", role: "assistant", content: "x", search: { status: "done", sources: [] } },
        ],
      },
    ];
    const store = new Map([["neuralgtr.conversations.v1", JSON.stringify(chats)]]);
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => store.get(k) ?? null } });
    const [chat] = loadConversations();
    expect(chat.messages.map((m) => m.search?.status)).toEqual(["stopped", "done"]);
  });
});

describe("saveConversations", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("never stores private chats", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: { setItem: (k: string, v: string) => store.set(k, v) } });
    saveConversations([
      { id: "a", title: "kept", messages: [], updatedAt: 0 },
      { id: "b", title: "secret", messages: [{ id: "m", role: "user", content: "secret" }], updatedAt: 0, private: true },
    ]);
    const saved = store.get("neuralgtr.conversations.v1") ?? "";
    expect(JSON.parse(saved).map((c: { id: string }) => c.id)).toEqual(["a"]);
    expect(saved).not.toContain("secret");
  });
});
