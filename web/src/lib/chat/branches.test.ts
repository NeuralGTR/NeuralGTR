import { describe, expect, it } from "vitest";

import { forkAt, forkBranches, switchBranch } from "@/lib/chat/branches";
import type { ChatMessage } from "@/types/chat";

const msg = (id: string, role: ChatMessage["role"] = "user"): ChatMessage => ({ id, role, content: id });

describe("branches", () => {
  it("keeps the old tail when editing and flips between versions", () => {
    const chat = [msg("q1"), msg("a1", "assistant"), msg("q2"), msg("a2", "assistant")];
    const edited = forkAt(chat, 2, msg("q2b"));
    expect(edited.map((m) => m.id)).toEqual(["q1", "a1", "q2b"]);
    const live = [...edited, msg("a2b", "assistant")];
    const back = switchBranch(live, "q2b", 0);
    expect(back.map((m) => m.id)).toEqual(["q1", "a1", "q2", "a2"]);
    expect(back[2].branches?.index).toBe(0);
    const again = switchBranch(back, "q2", 1);
    expect(again.map((m) => m.id)).toEqual(["q1", "a1", "q2b", "a2b"]);
  });

  it("adds a third version from any shown version", () => {
    let chat = [msg("q"), msg("a1", "assistant")];
    chat = [...chat.slice(0, 1), { ...msg("a2", "assistant"), branches: forkBranches(chat, 1, msg("a2", "assistant")) }];
    chat = [...chat.slice(0, 1), { ...msg("a3", "assistant"), branches: forkBranches(chat, 1, msg("a3", "assistant")) }];
    expect(chat[1].branches?.tails.map((t) => t[0].id)).toEqual(["a1", "a2", "a3"]);
    expect(switchBranch(chat, "a3", 0)[1].id).toBe("a1");
  });
});
