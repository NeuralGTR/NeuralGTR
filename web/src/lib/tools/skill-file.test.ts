import { describe, expect, it } from "vitest";

import { frontMatter, skillMarkdown, skillSlug } from "./skill-file";

// One SKILL.md reader and writer for the browser store, the desktop app's skill folders and ngtr.
describe("the SKILL.md format", () => {
  it.each([
    ["flat values", "---\nname: a\ndescription: \"b c\"\n---\nbody", { name: "a", description: "b c" }, "body"],
    ["keys in any case, single quotes", "---\nName: a\nDescription: 'b'\n---\n\nbody\n", { name: "a", description: "b" }, "body"],
    ["folded value", "---\nname: a\ndescription: >\n  one\n  two\n---\nx", { name: "a", description: "one two" }, "x"],
    ["a byte-order mark", "\uFEFF---\nname: a\n---\nx", { name: "a" }, "x"],
    ["no front matter", "  just text  ", {}, "just text"],
  ])("reads %s", (_name, text, meta, body) => {
    expect(frontMatter(text)).toEqual({ meta, body });
  });

  it.each([
    ['quotes and backslashes', 'Say "hi" to C:\\path'],
    ["spread over lines", "one\n  two\tthree"],
    ["empty", ""],
  ])("reads back what it wrote: %s", (_name, description) => {
    const { meta, body } = frontMatter(skillMarkdown("my-skill", description, "\nDo it.\n"));
    expect(meta).toEqual({ name: "my-skill", description: description.replace(/\s+/g, " ").trim() });
    expect(body).toBe("Do it.");
  });

  it.each([
    ["Review PR", "review-pr"],
    ["--a b--", "a-b"],
    ["x".repeat(80), "x".repeat(64)],
  ])("names %j as %j", (raw, want) => {
    expect(skillSlug(raw)).toBe(want);
  });
});
