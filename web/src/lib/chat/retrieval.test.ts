import { afterEach, describe, expect, it, vi } from "vitest";

import { fuseRanks, type Passage } from "@/lib/search/rank";
import type { ChatMessage } from "@/types/chat";

import { cosine, densePool, fitDocumentsHybrid, queryText } from "./retrieval";

const doc = (id: string, text: string) => ({ id, name: `${id}.txt`, size: text.length, kind: "text" as const, text, truncated: false });

describe("fuseRanks", () => {
  it("ranks a passage high when either keywords or meaning rank it high", () => {
    const p = (index: number, score: number): Passage => ({ doc: 0, index, text: `p${index}`, score });
    // p0: best keyword match, worst meaning; p1: no keywords, best meaning; p2: middling.
    const fused = fuseRanks([p(0, 5), p(1, 0), p(2, 1)], [0.1, 0.9, 0.5]);
    expect(fused[1].score).toBeGreaterThan(0);
    expect(fused[2].score).toBeGreaterThan(fused[1].score); // in both lists beats one list
    expect(fused[0].score).toBeGreaterThan(fused[1].score); // a keyword hit counts twice over none
  });
});

describe("fitDocumentsHybrid", () => {
  afterEach(() => vi.unstubAllGlobals());

  const filler = "Unrelated sentence about gardening and tomatoes in the summer. ".repeat(200);
  // No word in common with the question: only the embeddings can find it.
  const secret = "The rocket's ignition sequence is kept in vault seven under the north tower.";
  const history: ChatMessage[] = [{ id: "m", role: "user", content: "", attachments: [doc("a", `${filler}${secret} ${filler}`)] }];

  it("finds a passage by meaning when the embedding server answers", async () => {
    // A fake embedder: the query and the secret passage point the same way.
    const vec = (t: string) => (t.startsWith("Instruct:") || t.includes("vault") ? [1, 0] : [0, 1]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const { input } = JSON.parse(init.body as string) as { input: string[] };
        return Response.json({ embeddings: input.map(vec) });
      }),
    );
    const fitted = await fitDocumentsHybrid(history, "How do I start the launch?", 1500);
    expect(fitted[0].attachments![0].text).toContain("vault seven");
  });

  it("leaves small documents alone and falls back to keywords without a server", async () => {
    expect(await fitDocumentsHybrid(history, "q", 1_000_000)).toBe(history);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    const fitted = await fitDocumentsHybrid(history, "Where is vault seven?", 1500);
    expect(fitted[0].attachments![0].text).toContain("vault seven");
  });
});

describe("helpers", () => {
  it("adds the query instruction and computes cosine of unit vectors", () => {
    expect(queryText("x")).toMatch(/^Instruct: .*\nQuery: x$/);
    expect(cosine(Float32Array.from([1, 0]), Float32Array.from([0, 1]))).toBe(0);
  });
});

describe("densePool", () => {
  it("embeds only the best keyword matches of a huge file", () => {
    const passages: Passage[] = Array.from({ length: 10 }, (_, index) => ({ doc: 0, index, text: `p${index}`, score: index === 7 ? 3 : index === 2 ? 1 : 0 }));
    expect(densePool(passages, 3).map((p) => p.index)).toEqual([7, 2, 0]);
  });
});
