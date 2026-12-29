import { describe, expect, it } from "vitest";

import type { ChatMessage } from "@/types/chat";

import { mergeMessages, pushable } from "./client";
import type { SharedMessage } from "./types";

const me = "usr_me";
const remote = (id: string, content: string, seq: number, author = "usr_ana", role: "user" | "assistant" = "user"): SharedMessage => ({
  id,
  role,
  content,
  seq,
  updatedAt: seq,
  author: { id: author, name: author === me ? "Me" : "Ana" },
});

describe("shared chat merge", () => {
  it("adds other people's messages in server order", () => {
    const local: ChatMessage[] = [remote("a", "first", 1)];
    const out = mergeMessages(local, [remote("c", "third", 3), remote("b", "second", 2)], me);
    expect(out.map((m) => m.id)).toEqual(["a", "b", "c"]);
  });

  it("keeps the local text of a reply you are still writing", () => {
    const local: ChatMessage[] = [{ id: "r", role: "assistant", content: "Hello, wor" }];
    const out = mergeMessages(local, [remote("r", "Hel", 4, me, "assistant")], me);
    expect(out[0]).toMatchObject({ content: "Hello, wor", seq: 4, author: { id: me } });
  });

  it("lets the server's copy of someone else's message win", () => {
    const local: ChatMessage[] = [remote("x", "old", 1)];
    expect(mergeMessages(local, [remote("x", "new", 1)], me)[0].content).toBe("new");
  });

  it("keeps unsent messages last and drops removed ones on a full load", () => {
    const local: ChatMessage[] = [remote("gone", "removed by the owner", 1), remote("kept", "still there", 2), { id: "mine", role: "user", content: "not sent yet" }];
    const out = mergeMessages(local, [remote("kept", "still there", 2), remote("new", "from Ana", 3)], me, true);
    expect(out.map((m) => m.id)).toEqual(["kept", "new", "mine"]);
  });

  it("sends only the shared fields", () => {
    const m: ChatMessage = { id: "a", role: "user", content: "hi", seq: 3, author: { id: me, name: "Me" }, branches: { tails: [], index: 0 } };
    expect(pushable(m)).toEqual({ id: "a", role: "user", content: "hi" });
  });
});
