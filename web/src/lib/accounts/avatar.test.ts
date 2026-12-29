import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { avatarBackground } from "./avatar";

describe("avatarBackground", () => {
  it("gives an account the same picture every time", () => {
    const id = randomUUID();
    expect(avatarBackground(id, 24)).toBe(avatarBackground(id, 24));
  });

  it("keeps the colours and their places at every size", () => {
    const id = randomUUID();
    const look = (size: number) => avatarBackground(id, size).replace(/circle [\d.]+px/g, "");
    expect(look(24)).toBe(look(44));
  });

  it("spreads accounts over every blend, and tells neighbouring ids apart", () => {
    const ids = Array.from({ length: 800 }, (_, i) => `user-${i}`);
    const counts = new Map<string, number>();
    for (const id of ids) {
      const base = avatarBackground(id, 24).split(", ").at(-1)!;
      counts.set(base, (counts.get(base) ?? 0) + 1);
    }
    expect(counts.size).toBe(8);
    expect(Math.min(...counts.values())).toBeGreaterThan(60);
    expect(new Set(ids.map((id) => avatarBackground(id, 24))).size).toBeGreaterThan(600);
  });
});
