import { describe, expect, it } from "vitest";

import { formatter, selectKey, translator } from "./core";

// Contract: code outside React (lib/, desktop, ngtr) formats the same ICU messages and named formats as components.
describe("translator", () => {
  it("formats plurals, selects and numbers from the catalog", () => {
    const t = translator("sidebar");
    expect(t("chat.shared", { members: 1 })).toBe("Shared · 1 person");
    expect(t("chat.shared", { members: 3 })).toBe("Shared · 3 people");
    expect(t("chat.confirmDelete", { role: "owner" })).toBe("Delete for everyone");
    expect(t("chat.confirmDelete", { role: "none" })).toBe("Delete this chat");
    expect(translator("composer")("attach.folderCapped", { count: 1500 })).toBe("Read the first 1,500 files of the folder.");
  });
});

describe("formatter", () => {
  it("applies the named formats", () => {
    const f = formatter("en", "UTC");
    expect(f.number(1234, "compact")).toBe("1.2K");
    expect(f.number(0.42, "percent")).toBe("42%");
    expect(f.list(["Search", "Think", "Canvas"], "and")).toBe("Search, Think, and Canvas");
    expect(f.list(["a.txt", "b.txt"], "unit")).toBe("a.txt, b.txt");
    expect(f.dateTime(new Date(Date.UTC(2026, 10, 30, 14, 5)), "short")).toBe("Nov 30, 2026");
    expect(f.relativeTime(new Date(Date.UTC(2026, 10, 29)), new Date(Date.UTC(2026, 10, 30)))).toBe("1 day ago");
  });
});

// Contract: ids with "-" (skill and command names) still pick their branch of an ICU select.
describe("selectKey", () => {
  it("picks the select branch of a hyphenated id", () => {
    const t = translator("code");
    expect(t("slash.app", { name: selectKey("auto-edit") })).toBe("Edit and run commands without asking");
    expect(t("slash.skillHint", { name: selectKey("create-skill") })).toBe("what the skill is for");
  });
});
