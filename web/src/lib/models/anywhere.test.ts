import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import { anywhereId, anywhereModel, anywhereModels, isAnywhereModel } from "./anywhere";

describe("models on the user's other computers", () => {
  it("name their computer and model, for any room and any model id", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const id = anywhereId(randomBytes(16).toString("base64url"));
      ids.add(id);
      const [m] = anywhereModels([{ id, name: "Studio Mac", platform: "darwin", models: [{ id: "org/Qwen:4b" }] }]);
      expect(anywhereModel(m.id)).toEqual({ computer: id, model: "org/Qwen:4b" });
    }
    expect(ids.size).toBe(500);
  });

  it.each(["gtr", "ext:local1abc:m", "ext:openai1:gpt-x", "ext:anywhere:m"])("%s isn't one", (id) => expect(isAnywhereModel({ id })).toBe(false));
});
