import { describe, expect, it } from "vitest";

import type { ChatMessage } from "@/types/chat";

import { contextShare, contextUsage } from "./context-usage";

const msg = (role: ChatMessage["role"], content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: content, role, content, ...extra });

describe("contextUsage", () => {
  it("estimates when the server reported nothing", () => {
    const u = contextUsage([msg("user", "a".repeat(40)), msg("assistant", "b".repeat(80))]);
    expect(u).toEqual({ used: 30, exact: false });
  });

  it("uses the last reply's reported prompt and adds what came after", () => {
    const u = contextUsage([
      msg("user", "hi"),
      msg("assistant", "hello", { stats: { tokens: 20, ms: 100, prompt: 500 } }),
      msg("user", "c".repeat(40)),
    ]);
    expect(u).toEqual({ used: 530, exact: true });
  });

  it("gives the share of the window", () => {
    expect(contextShare(8192, 32768)).toBe(0.25);
    expect(contextShare(100, undefined)).toBe(0);
  });
});
