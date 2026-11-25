import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_SETTINGS, loadConversations, loadSettings, moveToProject, saveConversations, savePrivate } from "./conversation-store";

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

describe("moveToProject", () => {
  const chat = { id: "c1", title: "Plans", messages: [], updatedAt: 5 };

  it("moves a chat into a project and keeps its place in history", () => {
    expect(moveToProject(chat, "p1")).toEqual({ ...chat, projectId: "p1" });
  });

  it("moves a chat between projects and out of them", () => {
    const inP1 = moveToProject(chat, "p1");
    expect(moveToProject(inP1, "p2").projectId).toBe("p2");
    const out = moveToProject(inP1);
    expect(out).toEqual(chat);
    expect("projectId" in out).toBe(false);
  });
});

describe("savePrivate", () => {
  it("turns a private chat into a normal one that is stored", () => {
    const priv = {
      id: "p1",
      title: "Private chat",
      updatedAt: 1,
      private: true,
      messages: [
        { id: "m1", role: "user" as const, content: "Plan a trip to Japan in April" },
        { id: "m2", role: "assistant" as const, content: "Sure." },
      ],
    };
    const saved = savePrivate(priv, 5);
    expect(saved.private).toBeUndefined();
    expect(saved.title).toBe("Plan a trip to Japan in April");
    expect(saved.updatedAt).toBe(5);
    expect(saved.messages).toHaveLength(2);
    expect(savePrivate({ ...priv, messages: [] }).title).toBe("New chat");
  });
});

describe("loadSettings", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("moves the old 256-token reply default to the new one, keeping other choices", () => {
    const load = (maxTokens: number) => {
      const store = new Map([["neuralgtr.settings.v1", JSON.stringify({ maxTokens })]]);
      vi.stubGlobal("window", { localStorage: { getItem: (k: string) => store.get(k) ?? null } });
      return loadSettings().maxTokens;
    };
    expect(load(256)).toBe(DEFAULT_SETTINGS.maxTokens);
    expect(DEFAULT_SETTINGS.maxTokens).toBe(4096);
    expect(load(1000)).toBe(1000);
  });
});
