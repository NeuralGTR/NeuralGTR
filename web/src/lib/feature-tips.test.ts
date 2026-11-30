import { describe, expect, it } from "vitest";

import { TIP_IDS, TIP_PACE, TIPS, markSeen, normalizeSeen, pickTip, tipText, type TipContext, type TipId, type TipPace } from "./feature-tips";

const ctx = (over: Partial<TipContext> = {}): TipContext => ({
  composerFocused: false,
  replies: 0,
  chats: 0,
  vision: false,
  streaming: false,
  available: new Set<TipId>(TIP_IDS),
  ...over,
});
const fresh: TipPace = { shown: 0, lastClosedAt: null, now: 100_000 };
const pick = (seen: string[], c: Partial<TipContext> = {}, pace: TipPace = fresh) => pickTip(true, seen, ctx(c), pace)?.id ?? null;

describe("pickTip", () => {
  it("shows nothing on a bare first load: tips wait until a feature is relevant", () => {
    // Only the memory tip has no condition, and its control is not on screen yet.
    const available = new Set<TipId>(TIP_IDS.filter((id) => id !== "memory"));
    expect(pick([], { available })).toBeNull();
  });

  it("shows the attach tip the first time the message box gets focus", () => {
    expect(pick([], { composerFocused: true })).toBe("attach");
  });

  it("goes through tips in priority order as features become relevant", () => {
    const after = { composerFocused: true, replies: 1, available: new Set<TipId>(["attach", "think", "model", "search"]) };
    expect(pick([], after)).toBe("attach");
    expect(pick(["attach"], after)).toBe("think");
    expect(pick(["attach", "think"], after)).toBe("model");
    // Search waits for a second reply.
    expect(pick(["attach", "think", "model"], after)).toBeNull();
    expect(pick(["attach", "think", "model"], { ...after, replies: 2 })).toBe("search");
  });

  it("never shows a seen tip again", () => {
    const all = { composerFocused: true, replies: 10, chats: 10 };
    expect(pick([...TIP_IDS], all)).toBeNull();
    for (const id of TIP_IDS) expect(pick([...TIP_IDS.filter((x) => x !== id)], all)).toBe(id);
  });

  it("skips tips whose control is not on screen", () => {
    expect(pick([], { composerFocused: true, available: new Set<TipId>(["think"]) })).toBeNull();
    expect(pick([], { replies: 1, available: new Set<TipId>(["model"]) })).toBe("model");
  });

  it("shows the memory tip as soon as its note is on screen", () => {
    expect(pick([], { available: new Set<TipId>(["memory"]) })).toBe("memory");
  });

  it("is quiet while a reply streams, when off, after the per-visit limit and during the cooldown", () => {
    const c = { composerFocused: true };
    expect(pick([], { ...c, streaming: true })).toBeNull();
    expect(pickTip(false, [], ctx(c), fresh)).toBeNull();
    expect(pick([], c, { ...fresh, shown: TIP_PACE.perVisit })).toBeNull();
    expect(pick([], c, { ...fresh, lastClosedAt: fresh.now - TIP_PACE.cooldownMs + 1 })).toBeNull();
    expect(pick([], c, { ...fresh, lastClosedAt: fresh.now - TIP_PACE.cooldownMs })).toBe("attach");
  });

  it("mentions images only when the model reads them", () => {
    expect(tipText("attach", ctx({ vision: true }))).toMatch(/images/);
    expect(tipText("attach", ctx({ vision: false }))).not.toMatch(/images/);
  });

  it("keeps every tip to one short sentence", () => {
    for (const t of TIPS) {
      const text = tipText(t.id, ctx({ vision: true }));
      expect(text).not.toBe("");
      expect(text.length).toBeLessThanOrEqual(90);
      expect(text.replace(/\.$/, "")).not.toMatch(/[.!?] /);
    }
  });

  it("has one entry per id", () => {
    expect(TIPS.map((t) => t.id).sort()).toEqual([...TIP_IDS].sort());
  });
});

describe("seen state", () => {
  it("adds an id once", () => {
    expect(markSeen([], "model")).toEqual(["model"]);
    expect(markSeen(["model"], "model")).toEqual(["model"]);
    expect(markSeen(["model"], "think")).toEqual(["model", "think"]);
  });

  it("drops unknown, repeated and non-string entries from stored data", () => {
    expect(normalizeSeen(["model", "model", "nope", 3, null, "think"])).toEqual(["model", "think"]);
    expect(normalizeSeen("model")).toEqual([]);
    expect(normalizeSeen(undefined)).toEqual([]);
  });
});
