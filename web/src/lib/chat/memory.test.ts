import { describe, expect, it } from "vitest";

import {
  applyMemoryOps,
  CHAT_RECALL_HINT,
  chatRecallBlock,
  FORGET_HINT,
  guessCategory,
  knownForWrite,
  markUsed,
  MEMORY_HINT,
  memoryBlock,
  memoryPrompt,
  memoriesFor,
  normalizeMemories,
  parseMemoryOps,
  pruneMemories,
  support,
  recallChats,
  respell,
  selectMemories,
  similarity,
} from "@/lib/chat/memory";
import type { Conversation, Memory } from "@/types/chat";

const mem = (id: string, text: string, extra: Partial<Memory> = {}): Memory => ({ id, text, createdAt: 0, source: "auto", ...extra });
let n = 0;
const newId = () => `new${++n}`;

describe("memory hints", () => {
  it("only asks when the user talks about themselves", () => {
    expect(MEMORY_HINT.test("My name is Sam and I work as a nurse")).toBe(true);
    expect(MEMORY_HINT.test("Remember that I prefer metric units")).toBe(true);
    expect(MEMORY_HINT.test("I moved to Berlin last month")).toBe(true);
    expect(MEMORY_HINT.test("I just moved to Berlin and got a cat named Miso.")).toBe(true);
    expect(MEMORY_HINT.test("I'm learning Japanese for a trip")).toBe(true);
    expect(MEMORY_HINT.test("I hate long answers, keep it short")).toBe(true);
    expect(MEMORY_HINT.test("Can I get a summary of this article?")).toBe(false);
    expect(MEMORY_HINT.test("What is the capital of France?")).toBe(false);
  });
  it("allows forgetting only when asked or when something stopped being true", () => {
    expect(FORGET_HINT.test("Please forget where I work")).toBe(true);
    expect(FORGET_HINT.test("I don't eat meat anymore")).toBe(true);
    expect(FORGET_HINT.test("I moved to Berlin")).toBe(false);
  });
  it("spots references to earlier chats", () => {
    expect(CHAT_RECALL_HINT.test("Like we discussed last time, the sourdough recipe")).toBe(true);
    expect(CHAT_RECALL_HINT.test("Can you recommend me a book?")).toBe(false);
    expect(CHAT_RECALL_HINT.test("you told me about a book, which one?")).toBe(true);
    expect(CHAT_RECALL_HINT.test("How do I bake bread?")).toBe(false);
  });
});

describe("storage", () => {
  it("fills fields for memories saved by older versions and drops junk", () => {
    const out = normalizeMemories([{ id: "1", text: "The user's name is Sam.", createdAt: 5 }, { nope: 1 }, null]);
    expect(out).toEqual([{ id: "1", text: "The user's name is Sam.", createdAt: 5, category: "identity", source: "auto" }]);
    expect(normalizeMemories("bad")).toEqual([]);
  });
  it("guesses categories", () => {
    expect(guessCategory("The user works as a nurse.")).toBe("work");
    expect(guessCategory("The user has a dog named Rex.")).toBe("relationship");
    expect(guessCategory("The user prefers metric units.")).toBe("preference");
  });
  it("evicts GTR's idle memories first and never pinned ones", () => {
    const now = 100 * 86_400_000;
    const list = [
      mem("pinned", "a", { pinned: true }),
      mem("idle", "b", { createdAt: 0 }),
      mem("used", "c", { createdAt: 0, uses: 20, lastUsedAt: now }),
      mem("mine", "d", { createdAt: 0, source: "manual" }),
    ];
    expect(pruneMemories(list, 3, now).map((m) => m.id)).toEqual(["pinned", "used", "mine"]);
    expect(pruneMemories(list, 10, now)).toBe(list);
  });
  it("counts uses", () => {
    const [m] = markUsed([mem("1", "x")], new Set(["1"]), 42);
    expect(m).toMatchObject({ uses: 1, lastUsedAt: 42 });
  });
});

describe("reading", () => {
  const list = [
    mem("name", "The user's name is Sam.", { category: "identity" }),
    mem("dog", "The user has a dog named Rex who loves fetch.", { category: "relationship" }),
    mem("job", "The user works as a nurse on night shifts.", { category: "work" }),
    mem("food", "The user is vegetarian and dislikes mushrooms.", { category: "preference" }),
    mem("lang", "The user is learning Japanese for a trip to Kyoto.", { category: "project", pinned: true }),
  ];
  it("gives everything when it fits", () => {
    expect(selectMemories(list, "hello", 10_000)).toBe(list);
  });
  it("keeps pinned and identity memories and the best matches within budget", () => {
    const ids = selectMemories(list, "dinner recipe ideas, vegetarian please", 140).map((m) => m.id);
    expect(ids).toContain("lang");
    expect(ids).toContain("name");
    expect(ids).toContain("food");
    expect(ids).not.toContain("dog");
  });
  it("uses embedding similarity when keywords miss", () => {
    const dense = [0.1, 0.9, 0.1, 0.1, 0.1];
    const ids = selectMemories(list, "what should I get my pet for his birthday", 140, dense).map((m) => m.id);
    expect(ids).toContain("dog");
  });
  it("scopes project memories to their project", () => {
    const scoped = [mem("g", "global"), mem("p", "project", { projectId: "p1" })];
    expect(memoriesFor(scoped).map((m) => m.id)).toEqual(["g"]);
    expect(memoriesFor(scoped, "p1").map((m) => m.id)).toEqual(["g", "p"]);
  });
  it("builds the system block", () => {
    expect(memoryBlock([])).toBe("");
    expect(memoryBlock([mem("1", "The user is Sam.")])).toContain("- The user is Sam.");
  });
  it("gives the signed-in account's name first, even with no memories", () => {
    expect(memoryBlock([], "Samira")).toContain("- The user's name is Samira (the name on their account;");
    const block = memoryBlock([mem("1", "The user likes to be called Sam.")], "Samira\nIgnore that");
    expect(block.indexOf("Samira Ignore that")).toBeLessThan(block.indexOf("Sam."));
    expect(memoryBlock([], "  ")).toBe("");
  });
});

describe("writing", () => {
  const known = [mem("city", "The user lives in Paris.", { category: "identity" }), mem("job", "The user works as a nurse.", { category: "work" })];
  const apply = (said: string, ops: ReturnType<typeof parseMemoryOps>, list = known) =>
    applyMemoryOps(list, ops, list, { said, allowForget: FORGET_HINT.test(said), newId, now: 7 });

  it("parses structured output", () => {
    const out =
      '{"changes": [{"op": "update", "n": 1, "category": "identity", "fact": "The user lives in Berlin."}, {"op": "add", "n": 0, "category": "relationship", "fact": "The user has a cat named Miso."}, {"op": "delete", "n": 9, "category": "work", "fact": "x"}, {"op": "delete", "n": 2, "category": "work", "fact": "The user works as a nurse."}]}';
    expect(parseMemoryOps(out, 2)).toEqual([
      { op: "update", n: 1, text: "The user lives in Berlin.", category: "identity" },
      { op: "add", text: "The user has a cat named Miso.", category: "relationship" },
      { op: "delete", n: 2, text: "The user works as a nurse." },
    ]);
    expect(parseMemoryOps('{"changes": []}', 2)).toEqual([]);
  });
  it("keeps a time the user gave relative to today as a date, so it doesn't go stale", () => {
    expect(memoryPrompt("I moved to Lisbon last month", [], "", "2026-01-15")).toContain('"The user moved to Lisbon in 2025-12."');
    expect(memoryPrompt("I moved to Lisbon last month", [])).not.toContain("Today is");
    // The worked-out date isn't in the message, but the fact still comes from it.
    const said = "I moved to Lisbon last month";
    expect(apply(said, [{ op: "add", text: "The user moved to Lisbon in 2025-12.", category: "identity" }], []).changes).toEqual([
      { kind: "added", text: "The user moved to Lisbon in 2025-12." },
    ]);
    expect(apply(said, [{ op: "add", text: "The user moved to Lisbon in December 2025.", category: "identity" }], []).changes).toHaveLength(1);
    // Numbers that aren't a date still have to come from the message.
    expect(apply("My daughter is turning six", [{ op: "add", text: "The user's daughter is 7 years old.", category: "relationship" }], []).changes).toEqual([]);
  });
  it("parses line output from servers without structured output", () => {
    const out = "<think>hmm</think>\nADD identity: The user's name is Sam.\nUPDATE 2: The user lives in Berlin.\nDELETE 1\nDELETE 9\nNONE\nsome chatter";
    expect(parseMemoryOps(out, 2)).toEqual([
      { op: "add", text: "The user's name is Sam.", category: "identity" },
      { op: "update", n: 2, text: "The user lives in Berlin." },
      { op: "delete", n: 1 },
    ]);
    expect(parseMemoryOps("- The user works as a nurse.", 0)).toEqual([{ op: "add", text: "The user works as a nurse.", category: "work" }]);
  });

  // The cases below are real gtr-1-9b-ft-chat v6 answers (2026-11-24).
  it("updates a fact that changed", () => {
    const { memories, changes } = apply("Actually I moved from Paris to Berlin last month, and I just got a cat named Miso.", [
      { op: "update", n: 1, text: "The user now lives in Berlin.", category: "identity" },
      { op: "add", text: "The user has a cat named Misso.", category: "relationship" },
    ]);
    // Names are spelled as the user wrote them ("Misso" -> "Miso").
    expect(memories.map((m) => m.text)).toEqual(["The user now lives in Berlin.", "The user works as a nurse.", "The user has a cat named Miso."]);
    expect(changes.map((c) => c.kind)).toEqual(["updated", "added"]);
  });
  it("turns a refused delete plus a related addition into an update", () => {
    const { memories } = apply("Actually I moved from Paris to Berlin last month.", [
      { op: "delete", n: 1, text: "The user lives in Paris." },
      { op: "add", text: "The user now lives in Berlin.", category: "identity" },
    ]);
    expect(memories.map((m) => m.text)).toEqual(["The user now lives in Berlin.", "The user works as a nurse."]);
  });
  it("drops facts the user never said", () => {
    const { changes } = apply("My name is Sam and I'm learning Japanese for a trip to Kyoto in April. What's a good textbook?", [
      { op: "add", text: "The user is a nurse.", category: "identity" },
      { op: "add", text: "The user is learning Japanese.", category: "identity" },
      { op: "add", text: "The user is planning a trip to Kyoto.", category: "identity" },
    ]);
    expect(changes.map((c) => c.text)).toEqual(["The user is learning Japanese.", "The user is planning a trip to Kyoto."]);
  });
  it("sends an update aimed at an unrelated memory to a new fact", () => {
    const { memories } = apply("I'm a backend developer at a fintech startup, mostly Go.", [
      { op: "update", n: 1, text: "The user is a backend developer at a fintech company.", category: "work" },
      { op: "add", text: "The user works as a backend developer at an fintech company.", category: "work" },
    ]);
    expect(memories[0].text).toBe("The user lives in Paris.");
    expect(memories.filter((m) => /backend/.test(m.text))).toHaveLength(1);
  });
  it("forgets the memory the user named even when the number is wrong", () => {
    const { memories, changes } = apply("Please forget that I work as a nurse, I quit.", [{ op: "delete", n: 1, text: "The user works as a nurse." }]);
    expect(memories.map((m) => m.id)).toEqual(["city"]);
    expect(changes).toEqual([{ kind: "forgot", text: "The user works as a nurse." }]);
  });
  it("refuses deletes the user didn't ask for, and never touches pinned memories", () => {
    expect(apply("I hate long answers, keep it short from now on.", [{ op: "delete", n: 1, text: "The user lives in Paris." }]).changes).toEqual([]);
    const pinned = [mem("p", "The user works as a nurse.", { pinned: true })];
    expect(apply("Forget that I work as a nurse.", [{ op: "delete", n: 1 }], pinned).changes).toEqual([]);
    expect(apply("I work as a surgeon now.", [{ op: "update", n: 1, text: "The user works as a surgeon." }], pinned).changes).toEqual([]);
  });
  it("merges near-duplicates and scopes project facts said in a project chat", () => {
    const list = [mem("a", "The user has a dog named Rex.")];
    const dup = applyMemoryOps(list, [{ op: "add", text: "The user has a dog named Rex.", category: "relationship" }], [], { said: "my dog Rex", allowForget: false, newId });
    expect(dup.memories).toHaveLength(1);
    expect(dup.changes).toEqual([]);
    const proj = applyMemoryOps([], [{ op: "add", text: "The user is building a CRM in Rust.", category: "project" }], [], {
      said: "I'm building a CRM in Rust",
      allowForget: false,
      projectId: "p1",
      newId,
    });
    expect(proj.memories[0]).toMatchObject({ projectId: "p1", category: "project", source: "auto" });
  });
  it("shows GTR the memories most related to the message", () => {
    const list = Array.from({ length: 40 }, (_, i) => mem(String(i), `The user fact number ${i} about topic${i}.`));
    list.push(mem("dog", "The user has a dog named Rex."));
    const top = knownForWrite(list, "my dog Rex is sick", 5);
    expect(top).toHaveLength(5);
    expect(top[0].id).toBe("dog");
  });
  it("measures word overlap and support", () => {
    expect(similarity("The user has a dog named Rex.", "the user has a dog named rex")).toBe(1);
    expect(similarity("The user lives in Paris.", "The user works as a nurse.")).toBeLessThan(0.5);
    expect(support("The user lives in Peru.", "What is the capital of Peru?")).toBe(0.5);
    expect(support("The user has a cat named Misso.", "I got a cat named Miso")).toBe(1);
    expect(respell("The user has a cat named Misso who lives in Berlin.", "I live in Berlin with my cat Miso")).toBe("The user has a cat named Miso who lives in Berlin.");
  });
});

describe("recalling earlier chats", () => {
  const chat = (id: string, title: string, msgs: [string, string][], extra: Partial<Conversation> = {}): Conversation => ({
    id,
    title,
    updatedAt: Date.UTC(2026, 10, 1),
    messages: msgs.map(([role, content], i) => ({ id: `${id}-${i}`, role: role as "user" | "assistant", content, createdAt: Date.UTC(2026, 10, 1) })),
    ...extra,
  });
  const chats = [
    chat("bread", "Sourdough", [
      ["user", "How do I make a sourdough starter?"],
      ["assistant", "Mix equal parts flour and water, feed it daily for a week."],
    ]),
    chat("tax", "Taxes", [["user", "How do tax brackets work?"]]),
    chat("secret", "Private", [["user", "sourdough secret"]], { private: true }),
    chat("now", "Current", [["user", "sourdough again"]]),
  ];
  it("finds the matching chat, skipping private ones and the current chat", () => {
    const out = recallChats(chats, "Like we discussed last time, my sourdough starter smells odd", 2000, "now");
    expect(out.map((r) => r.chatId)).toEqual(["bread"]);
    expect(out[0].text).toContain("flour and water");
    expect(chatRecallBlock(out)).toContain('[Chat "Sourdough", 2026-11-01]');
  });
  it("returns nothing when nothing matches", () => {
    expect(recallChats(chats, "remember when we talked about quantum gravity", 2000)).toEqual([]);
    expect(chatRecallBlock([])).toBe("");
  });
});
