import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { MAX_FOLDER_FILES, contextOverflow, documentBudget, errorSummary, isZip, pastedFiles, readAttachments, shrinkFor, zipEntryWanted, zipFiles } from "@/lib/chat/attachments";
import type { Attachment } from "@/types/chat";

const zip = (name: string, files: Record<string, string>) =>
  new File([zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))], name, { type: "application/zip" });

describe("zip attachments", () => {
  it("recognises zip files by extension or type", () => {
    expect(isZip(new File([], "a.zip"))).toBe(true);
    expect(isZip(new File([], "a", { type: "application/x-zip-compressed" }))).toBe(true);
    expect(isZip(new File([], "a.txt"))).toBe(false);
  });

  it("keeps text, code and PDFs, skips dependency folders, dotfiles and binaries", () => {
    expect(zipEntryWanted("src/main.py")).toBe(true);
    expect(zipEntryWanted("docs/paper.pdf")).toBe(true);
    expect(zipEntryWanted("node_modules/x/index.js")).toBe(false);
    expect(zipEntryWanted("__MACOSX/._main.py")).toBe(false);
    expect(zipEntryWanted("src/.env")).toBe(false);
    expect(zipEntryWanted("app.exe")).toBe(false);
    expect(zipEntryWanted("src/")).toBe(false);
    expect(zipEntryWanted("pic.png")).toBe(false);
    expect(zipEntryWanted("pic.png", { images: true })).toBe(true);
  });

  it("opens an archive into files named by their path in it", async () => {
    const files = await zipFiles(zip("project.zip", { "src/a.py": "print(1)", "README.md": "# hi", "node_modules/b.js": "x", "bin.dll": "z" }));
    expect(files.map((f) => f.webkitRelativePath).sort()).toEqual(["project.zip/README.md", "project.zip/src/a.py"]);
    expect(await files.find((f) => f.name === "a.py")!.text()).toBe("print(1)");
  });

  it("stops at the folder file limit", async () => {
    const many = Object.fromEntries(Array.from({ length: MAX_FOLDER_FILES + 5 }, (_, i) => [`f${i}.txt`, `file ${i}`]));
    expect(await zipFiles(zip("many.zip", many))).toHaveLength(MAX_FOLDER_FILES);
  });

  it("reports a file that is not really a zip", async () => {
    await expect(zipFiles(new File(["not a zip"], "broken.zip"))).rejects.toThrow(/could not be opened/);
  });
});

describe("readAttachments", () => {
  it("reads many files and zips together, collecting the problems", async () => {
    const read: Attachment[] = [];
    let started = 0;
    let done = 0;
    const errors = await readAttachments(
      [
        new File(["one"], "one.txt"),
        new File(["two"], "two.md"),
        zip("code.zip", { "lib/x.ts": "export const x = 1;", "lib/y.ts": "export const y = 2;" }),
        new File([new Uint8Array([0, 1, 2])], "blob.bin"),
        zip("empty.zip", { "image.exe": "?" }),
      ],
      { onRead: (a) => read.push(a), onStart: (n) => (started = n), onDone: () => done++ },
    );
    expect(read.map((a) => a.path ?? a.name).sort()).toEqual(["code.zip/lib/x.ts", "code.zip/lib/y.ts", "one.txt", "two.md"]);
    expect(started).toBe(5);
    expect(done).toBe(5);
    expect(errors).toHaveLength(2);
    expect(errors.join(" ")).toMatch(/blob\.bin: unsupported/);
    expect(errors.join(" ")).toMatch(/empty\.zip: no text/);
  });

  it("summarises several errors in one line", () => {
    expect(errorSummary([])).toBeNull();
    expect(errorSummary(["a failed"])).toBe("a failed");
    expect(errorSummary(["a failed", "b", "c"])).toBe("a failed (and 2 more files skipped)");
  });
});

describe("context overflow", () => {
  it("reads llama-server, OpenAI and Anthropic errors", () => {
    expect(contextOverflow(new Error("request (318623 tokens) exceeds the available context size (262144 tokens), try increasing it"))).toEqual({
      requested: 318623,
      limit: 262144,
    });
    expect(contextOverflow("This model's maximum context length is 128000 tokens. However, your messages resulted in 150,000 tokens.")).toEqual({
      requested: 150000,
      limit: 128000,
    });
    expect(contextOverflow("prompt is too long: 250000 tokens > 200000 maximum")).toEqual({ requested: 250000, limit: 200000 });
    expect(contextOverflow(new Error("Model server unavailable"))).toBeNull();
  });

  it("shrinks the document budget below the overshoot", () => {
    const scale = shrinkFor({ requested: 318623, limit: 262144 });
    expect(scale).toBeLessThan(262144 / 318623);
    expect(shrinkFor({ requested: 100, limit: 99 })).toBeLessThanOrEqual(0.85);
    expect(documentBudget(262144, 4096, scale)).toBeLessThan(documentBudget(262144, 4096));
    expect(documentBudget(2048, 4096)).toBe(4000);
  });
});

describe("pastedFiles", () => {
  const file = new File(["hi"], "a.txt", { type: "text/plain" });
  it("reads files, or file items when only those list them", () => {
    expect(pastedFiles({ files: [file], items: [] } as unknown as DataTransfer)).toEqual([file]);
    const items = [
      { kind: "string", getAsFile: () => null },
      { kind: "file", getAsFile: () => file },
    ];
    expect(pastedFiles({ files: [], items } as unknown as DataTransfer)).toEqual([file]);
    expect(pastedFiles({ files: [], items: [{ kind: "string", getAsFile: () => null }] } as unknown as DataTransfer)).toEqual([]);
    expect(pastedFiles(null)).toEqual([]);
  });
});
