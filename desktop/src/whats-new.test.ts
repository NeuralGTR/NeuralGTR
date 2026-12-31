import { describe, expect, it } from "vitest";

import { pickWhatsNew, whatsNewSince } from "./whats-new";

describe("whatsNewSince", () => {
  it.each([
    ["after an update: the releases since the version seen", { seen: "0.3.0" }, true, "0.4.0", { since: "0.3.0" }],
    ["a beta seen counts as its version", { seen: "0.3.0-beta.2" }, true, "0.4.0", { since: "0.3.0" }],
    ["already seen", { seen: "0.4.0" }, true, "0.4.0", null],
    ["after going back to an older version", { seen: "0.5.0" }, true, "0.4.0", null],
    ["a fresh install", null, false, "0.4.0", null],
    ["updated from a version without the dialog: this version's notes", null, true, "0.4.0", { since: null }],
    ["a broken record counts as none", { seen: 42 }, true, "0.4.0", { since: null }],
  ])("%s", (_, raw, usedBefore, running, want) => {
    expect(whatsNewSince(raw, usedBefore, running)).toEqual(want);
  });
});

describe("pickWhatsNew", () => {
  const rel = (version: string) => ({ version, name: version, date: "2026-12-01", url: `https://github.com/o/r/releases/tag/v${version}`, notes: "" });
  const all = { version: "0.4.0", releases: [rel("0.4.0"), rel("0.3.1"), rel("0.3.0")] };
  it.each([
    ["the releases after the version seen", "0.3.0", ["0.4.0", "0.3.1"]],
    ["only the running version's without one", null, ["0.4.0"]],
    ["nothing when the seen version is the newest listed", "0.4.0", null],
  ])("%s", (_, since, want) => {
    expect(pickWhatsNew(all, since)?.releases.map((r) => r.version) ?? null).toEqual(want);
  });
});
