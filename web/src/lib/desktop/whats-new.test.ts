import { describe, expect, it } from "vitest";

import { parseWhatsNew, WHATS_NEW_MAX_NOTES, WHATS_NEW_MAX_RELEASES } from "./whats-new";

/** Contracts of the notes the dialog after an update shows (whats-new.ts, docs/product/desktop.md#whats-new-after-an-update). */
const R = { version: "0.4.0", name: "NeuralGTR 0.4.0", date: "2026-12-01", url: "https://github.com/o/r/releases/tag/v0.4.0", notes: "## New\n\n- Things" };

describe("parseWhatsNew", () => {
  it("keeps a good answer as is", () => {
    expect(parseWhatsNew({ version: "0.4.0", releases: [R] })).toEqual({ version: "0.4.0", releases: [R] });
  });

  it.each([
    ["not an object", "x"],
    ["a bad running version", { version: "latest", releases: [R] }],
    ["no list", { version: "0.4.0" }],
    ["no release left after the checks", { version: "0.4.0", releases: [{ ...R, url: "https://example.com/x" }] }],
    ["an empty list", { version: "0.4.0", releases: [] }],
  ])("refuses %s", (_, raw) => {
    expect(parseWhatsNew(raw)).toBeNull();
  });

  it("drops bad releases and repeats, names a nameless one by its version, and caps the notes and the list", () => {
    const many = Array.from({ length: WHATS_NEW_MAX_RELEASES + 3 }, (_, i) => ({ ...R, version: `0.${40 - i}.0` }));
    expect(parseWhatsNew({ version: "0.40.0", releases: many })?.releases).toHaveLength(WHATS_NEW_MAX_RELEASES);
    const got = parseWhatsNew({
      version: "0.4.0",
      releases: [{ ...R, name: " ", notes: "x".repeat(WHATS_NEW_MAX_NOTES + 5) }, R, { ...R, version: "0.3.0", date: "yesterday" }],
    });
    expect(got?.releases).toEqual([{ ...R, name: "0.4.0", notes: "x".repeat(WHATS_NEW_MAX_NOTES) }]);
  });
});
