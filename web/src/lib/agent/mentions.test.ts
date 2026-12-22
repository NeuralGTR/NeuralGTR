import { describe, expect, it } from "vitest";

import { completeMention, findMentions, foldersOf, matchFiles, mentionAt, mentionedFiles, mentionOptions } from "./mentions";

describe("@path mentions", () => {
  it.each([
    ["look at @src/a.ts#20-45 please", { path: "src/a.ts", from: 20, to: 45 }],
    ["@src/a.ts#L37-L42", { path: "src/a.ts", from: 37, to: 42 }],
    ["see @a.ts#L12", { path: "a.ts", from: 12, to: 12 }],
    ["backwards @a.ts#9-3", { path: "a.ts", from: 9, to: 9 }],
    ["whole @README.md", { path: "README.md" }],
    ["spaced @my\\ file.txt ok", { path: "my file.txt" }],
    ["(see @src/) for it", { path: "src/" }],
    ["read @README.md, then @a.ts.", { path: "README.md" }],
  ])("%s", (text, want) => {
    const [m] = findMentions(text);
    expect({ path: m.path, ...(m.from ? { from: m.from, to: m.to } : {}) }).toEqual(want);
  });

  it("an e-mail address isn't one", () => expect(findMentions("mail me at a@b.com")).toEqual([]));
});

describe("completion", () => {
  it("finds the @word under the cursor", () => {
    expect(mentionAt("fix @src/ma", 11)).toEqual({ start: 4, query: "src/ma" });
    expect(mentionAt("fix @src/ma later", 17)).toBeNull();
    expect(mentionAt("a@b", 3)).toBeNull();
    expect(mentionAt("@my\\ fi", 7)).toEqual({ start: 0, query: "my fi" });
  });

  it("ranks name prefix, then name, then path, then fuzzy", () => {
    const files = ["web/src/lib/chat/chat-title.ts", "src/title.ts", "docs/titles/x.md", "src/subtitle.ts", "t/i/t/l/e.ts"];
    expect(matchFiles(files, "title")).toEqual(["src/title.ts", "src/subtitle.ts", "web/src/lib/chat/chat-title.ts", "docs/titles/x.md", "t/i/t/l/e.ts"]);
  });

  it("lists every folder once", () => expect(foldersOf(["a/b/c.ts", "a/d.ts", "e.ts"]).sort()).toEqual(["a/", "a/b/"]));

  it("offers references by name first, then folders and files", () =>
    expect(mentionOptions("do", ["docs/x.md", "src/dom.ts"], [{ name: "docs", source: "../product-docs" }, { name: "api", source: "a/b" }])).toEqual([
      { kind: "reference", name: "docs", source: "../product-docs" },
      { kind: "folder", path: "docs/" },
      { kind: "file", path: "src/dom.ts" },
      { kind: "file", path: "docs/x.md" },
    ]));

  it.each([
    ["fix @sr", 7, "src/a b.ts", "fix @src/a\\ b.ts ", 17],
    ["fix @sr and more", 7, "src/a.ts", "fix @src/a.ts and more", 14],
    ["@READ|ME tail", 5, "README.md", "@README.md tail", 11],
    ["@my\\ fi", 7, "my file.txt", "@my\\ file.txt ", 14],
    ["@sr", 3, "src/", "@src/", 5],
    ["in @sr please", 6, "src/", "in @src/ please", 8],
  ])("%s completes to %s", (text, cursor, file, want, at) => {
    const start = mentionAt(text, cursor)!.start;
    expect(completeMention(text, cursor, start, file)).toEqual({ text: want, cursor: at });
  });
});

describe("what mentions attach", () => {
  // The desktop's read_file and list_dir as the agent host gets them: output, or an error with the tool's message.
  const disk: Record<string, string | string[]> = { "a.ts": ["one", "two", "three"].join("\n"), src: ["x.ts", "y/"], "bin.dat": "\0" };
  const read = async (tool: "read_file" | "list_dir", args: Record<string, unknown>) => {
    const p = String(args.path).replace(/\/$/, "");
    const f = disk[p];
    if (f === undefined) throw new Error(`No such file: /p/${p}`);
    if (tool === "list_dir") return { output: (f as string[]).join("\n") };
    if (Array.isArray(f)) throw new Error(`/p/${p} is a folder. Use list_dir.`);
    if (f.includes("\0")) throw new Error("This is a binary file.");
    const from = Number(args.offset ?? 1);
    const lines = f.split("\n").slice(from - 1, args.limit ? from - 1 + Number(args.limit) : undefined);
    return { output: lines.map((l, i) => `${from + i}\t${l}`).join("\n") };
  };

  it("reads files (only the lines asked), lists folders, skips references and non-files, reports the rest", async () => {
    const r = await mentionedFiles("see @a.ts#2-3 and @src/ with @docs, ask @here about @bin.dat and @a.ts#L2-3 again", ["docs"], read);
    expect(r.attachments).toEqual([
      { name: "a.ts#2-3", text: "2\ttwo\n3\tthree" },
      { name: "src/", text: "x.ts\ny/" },
    ]);
    expect(r.errors).toEqual(["@bin.dat: This is a binary file."]);
  });
});
