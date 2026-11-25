import { describe, expect, it } from "vitest";

import { steerable } from "./steer";

const q = (id: string, convId = "c", text = `msg ${id}`, files = 0) => ({ id, convId, text, attachments: Array(files).fill({}) });

describe("steerable", () => {
  it("takes this chat's plain queued messages, in order", () => {
    expect(steerable([q("1"), q("2", "other"), q("3")], "c").map((x) => x.id)).toEqual(["1", "3"]);
  });

  it("stops at a message with files or a /skill, so nothing jumps ahead of it", () => {
    expect(steerable([q("1"), q("2", "c", "see this", 1), q("3")], "c").map((x) => x.id)).toEqual(["1"]);
    expect(steerable([q("1", "c", "/summarize"), q("2")], "c")).toEqual([]);
  });

  it("takes nothing from an empty queue", () => {
    expect(steerable([], "c")).toEqual([]);
  });
});
