import { describe, expect, it } from "vitest";

import { addPairing, lobbyDecision, MAX_PHONES, type PhonePairing } from "./pairing";

const pairing = (n: number, via?: "account"): PhonePairing => ({
  id: `p${n}`,
  name: `Device ${n}`,
  relay: "https://relay.example",
  room: `room${n}`,
  key: "k",
  createdAt: n,
  access: "full",
  ...(via ? { via } : {}),
});
const full = (via: (i: number) => "account" | undefined) => Array.from({ length: MAX_PHONES }, (_, i) => pairing(i, via(i)));

// docs/product/remote.md#asking-once: a browser of the account is asked about once, or let in as Settings says; a
// browser that lost its pairing replaces an old account pairing instead of filling the list until joins are refused.
describe("lobbyDecision", () => {
  it.each([
    ["asks by default", "ask", [pairing(1)], { kind: "ask" }],
    ["lets in with the chosen access", "steer", [], { kind: "allow", access: "steer" }],
    ["asks when full but an account pairing can make room", "ask", full((i) => (i === 3 ? "account" : undefined)), { kind: "ask" }],
    ["lets in when full of account pairings", "full", full(() => "account"), { kind: "allow", access: "full" }],
    ["refuses without asking when full of linked devices", "ask", full(() => undefined), { kind: "refuse" }],
    ["refuses even when trusted if nothing can make room", "full", full(() => undefined), { kind: "refuse" }],
  ] as const)("%s", (_, trust, list, want) => {
    expect(lobbyDecision(trust, list)).toEqual(want);
  });
});

describe("addPairing", () => {
  it("adds while there is room", () => {
    expect(addPairing([pairing(1)], pairing(2)).map((p) => p.id)).toEqual(["p1", "p2"]);
  });

  it("replaces the oldest account pairing when full, never a linked device", () => {
    const list = full((i) => (i === 4 || i === 7 ? "account" : undefined));
    const next = addPairing(list, pairing(99, "account"));
    expect(next).toHaveLength(MAX_PHONES);
    expect(next.map((p) => p.id)).not.toContain("p4");
    expect(next.map((p) => p.id)).toContain("p7");
    expect(next.map((p) => p.id)).toContain("p0");
    expect(next.at(-1)?.id).toBe("p99");
  });
});

// docs/product/local-anywhere.md: browsers using the local models never push a Code device off the list, or the other way round.
it("each use has its own full list", () => {
  const list = addPairing(full(() => undefined), { ...pairing(99), use: "models" });
  expect(list).toHaveLength(MAX_PHONES + 1);
  const next = addPairing(list, pairing(100));
  expect(next.some((p) => p.id === "p0")).toBe(false);
  expect(next.some((p) => p.id === "p99")).toBe(true);
});
