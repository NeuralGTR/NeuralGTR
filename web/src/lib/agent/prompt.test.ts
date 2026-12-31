import { expect, it } from "vitest";

import { referenceMentions } from "./prompt";

it("a message attaches the references it names with @name, and an e-mail address names none", () => {
  const refs = [
    { name: "docs", source: "../product-docs", use: "" },
    { name: "effect", source: "Effect-TS/effect", use: "The library's source" },
  ];
  expect(referenceMentions("check @docs and mail me@effect.dev", refs).map((r) => r.name)).toEqual(["@docs"]);
  const [effect] = referenceMentions("(@Effect: how do layers work?)", refs);
  expect(effect).toMatchObject({ name: "@effect", text: expect.stringContaining("The library's source") });
});
