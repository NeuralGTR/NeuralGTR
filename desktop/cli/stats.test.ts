import { describe, expect, it } from "vitest";

import type { AgentItem } from "@/lib/agent/loop";
import type { CodeSession } from "@/lib/agent/protocol";

import { statsText } from "./stats";

const session = (id: string, model: string, items: AgentItem[]): CodeSession => ({ id, projectId: "p", title: id, createdAt: Date.UTC(2026, 10, 20), updatedAt: 0, items, todos: [], mode: "ask", model });
const reply = (id: string, usage?: { input: number; output: number; cached?: number }): AgentItem => ({ kind: "assistant", id, text: "ok", calls: [], at: 0, usage });
const user = (id: string): AgentItem => ({ kind: "user", id, text: "go", at: 0 });

describe("ngtr stats", () => {
  it("adds up each model's sessions and the providers' token counts, with a total", () => {
    const text = statsText(
      [
        session("a", "ext:k:gpt-5", [user("1"), reply("2", { input: 10_000, output: 500, cached: 7_500 })]),
        session("b", "ext:k:gpt-5", [user("3"), reply("4", { input: 2_000, output: 100 })]),
        session("c", "gtr-1-9b-ft-chat", [user("5"), reply("6")]),
      ],
      "site",
    );
    const lines = text.split("\n");
    expect(lines[0]).toBe("Sessions in site since 2026-11-20");
    const gpt = lines.find((l) => l.startsWith("ext:k:gpt-5"))!;
    expect(gpt.split(/\s{2,}/)).toEqual(["ext:k:gpt-5", "2", "2", "0", "0", "12,000", "600", "63%"]);
    // A server that sent no counts shows zero tokens and no cache share, not a made-up number.
    expect(lines.find((l) => l.startsWith("gtr-1-9b-ft-chat"))!.trim().endsWith("-")).toBe(true);
    expect(lines.find((l) => l.startsWith("Total"))!.split(/\s{2,}/).slice(1, 3)).toEqual(["3", "3"]);
  });

  it("says when there is nothing yet", () => {
    expect(statsText([], "every folder")).toBe("No sessions in every folder yet.\n");
  });
});
