import { afterEach, describe, expect, it, vi } from "vitest";

import { loadConversations } from "./conversation-store";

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
