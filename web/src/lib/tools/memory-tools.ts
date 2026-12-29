/**
 * Memory tools for chats (docs/product/memory.md#memory-tools): `remember`, `forget` and `recall`, so a model
 * can save, drop or look up a fact when the user asks ("remember that I'm vegan", "forget my old address").
 * They act on the same memories as Settings → Memory and the automatic memory after each reply, in the
 * page; pinned memories are never changed.
 */

import type { Memory, MemoryCategory } from "@/types/chat";

import { DUPLICATE, MAX_MEMORIES, MEMORY_CATEGORIES, bm25, guessCategory, pruneMemories, similarity } from "../chat/memory";

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required, additionalProperties: false });
const str = (description: string) => ({ type: "string", description });

export const MEMORY_TOOL_NAMES = ["remember", "forget", "recall"] as const;
export type MemoryToolName = (typeof MEMORY_TOOL_NAMES)[number];
export const isMemoryTool = (name: string): name is MemoryToolName => (MEMORY_TOOL_NAMES as readonly string[]).includes(name);

export const MEMORY_TOOLS = [
  {
    type: "function",
    function: {
      name: "remember",
      description:
        "Save a lasting fact about the user for future chats, when they ask you to remember something or share something worth keeping (name, preferences, projects). One fact per call, short, in the third person: \"The user is vegan.\" When it changes something you already know (a new city or job), name the old memory in replaces.",
      parameters: obj(
        {
          fact: str("The fact, e.g. The user prefers metric units."),
          category: { type: "string", enum: MEMORY_CATEGORIES.map((c) => c.id), description: "What kind of fact it is" },
          replaces: str("The saved memory this fact makes untrue, in a few words (e.g. lives in Lisbon); leave out for a new fact"),
        },
        ["fact"],
      ),
    },
  },
  {
    type: "function",
    function: {
      name: "forget",
      description: "Delete a saved memory when the user asks you to forget it or says it's no longer true.",
      parameters: obj({ fact: str("The memory to forget, in a few words") }, ["fact"]),
    },
  },
  {
    type: "function",
    function: {
      name: "recall",
      description: "Look up what you remember about the user on a topic (memories not already shown to you).",
      parameters: obj({ query: str("The topic, e.g. diet or work") }, ["query"]),
    },
  },
] as const;

export const MEMORY_TOOLS_PROMPT =
  "When the user asks you to remember, forget or recall something about them, use remember, forget or recall.";

export interface MemoryToolResult {
  output: string;
  ok: boolean;
  /** The new memory list, when the call changed it. */
  memories?: Memory[];
}

const CATEGORIES = new Set(MEMORY_CATEGORIES.map((c) => c.id));

/** Runs a memory tool on `list`; the caller saves `memories` when it is returned. */
export function runMemoryTool(
  name: MemoryToolName,
  args: Record<string, unknown>,
  list: Memory[],
  opts: { newId: () => string; projectId?: string; now?: number },
): MemoryToolResult {
  const now = opts.now ?? Date.now();
  const scoped = list.filter((m) => !m.projectId || m.projectId === opts.projectId);
  if (name === "remember") {
    const fact = String(args.fact ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (!fact) return { output: "fact is empty.", ok: false };
    const category = (CATEGORIES.has(String(args.category) as MemoryCategory) ? args.category : guessCategory(fact)) as MemoryCategory;
    // The fact changes one already saved ("moved to Porto" for "lives in Lisbon"): that memory gets the new text.
    const old = typeof args.replaces === "string" && args.replaces.trim() ? bestMatch(scoped, args.replaces) : undefined;
    if (old && !old.pinned) {
      if (old.text === fact) return { output: `Already remembered: ${fact}`, ok: true };
      const memories = list.map((m) => (m.id === old.id ? { ...m, text: fact, category, source: "auto" as const, updatedAt: now } : m));
      return { output: `Updated: "${old.text}" is now "${fact}"`, ok: true, memories };
    }
    const twin = scoped.find((m) => similarity(m.text, fact) >= DUPLICATE);
    if (twin) {
      if (twin.pinned || twin.text === fact || fact.length <= twin.text.length) return { output: `Already remembered: ${twin.text}`, ok: true };
      return { output: `Updated: ${fact}`, ok: true, memories: list.map((m) => (m.id === twin.id ? { ...m, text: fact, updatedAt: now } : m)) };
    }
    const m: Memory = { id: opts.newId(), text: fact, category, source: "auto", createdAt: now, updatedAt: now, ...(category === "project" && opts.projectId ? { projectId: opts.projectId } : {}) };
    const saved = `Saved: ${fact}${old?.pinned ? ` ("${old.text}" is pinned, so only the user can change it, in Settings → Memory.)` : ""}`;
    // A model that saved a changed fact without naming the old one sees what may now be untrue, and can forget it.
    const kin = scoped.filter((k) => k.category === category && !k.pinned && k.id !== old?.id).slice(-5);
    const check = kin.length ? `\nAlso saved about this (forget any that this makes untrue):\n${kin.map((k) => `- ${k.text}`).join("\n")}` : "";
    return { output: saved + check, ok: true, memories: pruneMemories([...list, m], MAX_MEMORIES, now) };
  }
  if (name === "forget") {
    const what = String(args.fact ?? "").trim();
    if (!what) return { output: "fact is empty.", ok: false };
    const target = bestMatch(scoped, what);
    if (!target) return { output: `Nothing remembered matches "${what}".`, ok: true };
    if (target.pinned) return { output: `"${target.text}" is pinned, so only the user can change it (Settings → Memory).`, ok: false };
    return { output: `Forgot: ${target.text}`, ok: true, memories: list.filter((m) => m.id !== target.id) };
  }
  const query = String(args.query ?? "").trim();
  const scores = bm25(scoped.map((m) => m.text), query);
  const hits = scoped
    .map((m, i) => ({ m, s: scores[i] }))
    .filter((x) => x.s > 0 || !query)
    .sort((a, b) => b.s - a.s)
    .slice(0, 8);
  return { output: hits.length ? hits.map((x) => `- ${x.m.text}`).join("\n") : "Nothing remembered about that.", ok: true };
}

/** The memory `what` names (BM25 plus word similarity), or none that matches well enough. */
function bestMatch(scoped: Memory[], what: string): Memory | undefined {
  const scores = bm25(scoped.map((m) => m.text), what).map((s, i) => s + similarity(scoped[i].text, what) * 2);
  const best = scores.reduce((b, s, i) => (s > (scores[b] ?? -1) ? i : b), -1);
  return best >= 0 && scores[best] > 0.3 ? scoped[best] : undefined;
}

export function describeMemoryCall(name: string, args: Record<string, unknown>): string {
  if (name === "remember") return `Remembered: ${String(args.fact ?? "")}`;
  if (name === "forget") return `Forgot: ${String(args.fact ?? "")}`;
  return `Recalled: ${String(args.query ?? "")}`;
}
