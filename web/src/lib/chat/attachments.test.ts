import { strToU8, zipSync } from "fflate";
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  MAX_FOLDER_FILES,
  MAX_VIDEO_BYTES_PER_REQUEST,
  documentBudget,
  errorSummary,
  isZip,
  messageContent,
  pastedFiles,
  readAttachments,
  withVideos,
  zipEntryWanted,
  zipFiles,
} from "@/lib/chat/attachments";
import { contextOverflow, shrinkFor } from "@/lib/chat/fit";
import { putFullText } from "@/lib/chat/file-store";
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

  it("keeps the order files were picked in, however long each takes", async () => {
    const slow = new File(["first"], "first.txt");
    let ready = () => {};
    slow.text = () => new Promise((resolve) => (ready = () => resolve("first")));
    const read: string[] = [];
    let done = 0;
    const all = readAttachments([slow, new File([new Uint8Array([0])], "bad.bin"), new File(["last"], "last.txt")], { onRead: (a) => read.push(a.name), onDone: () => done++ });
    await vi.waitFor(() => expect(done).toBe(2));
    expect(read).toEqual([]);
    ready();
    expect(await all).toHaveLength(1);
    expect(read).toEqual(["first.txt", "last.txt"]);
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

// Node has no module workers: the legacy build, with its worker loaded in this thread (a global pdf.js looks for).
vi.mock("pdfjs-dist", () => import("pdfjs-dist/legacy/build/pdf.mjs"));

/** A one-page PDF; without text it is what a scanner makes as far as the text layer goes. */
function pdf(text: string): File {
  const stream = text ? `BT /F1 12 Tf 10 50 Td (${text}) Tj ET` : "";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new File([out], "doc.pdf", { type: "application/pdf" });
}

describe("PDFs", () => {
  beforeAll(async () => {
    const worker = "pdfjs-dist/legacy/build/pdf.worker.mjs"; // untyped module, loaded by name
    vi.stubGlobal("pdfjsWorker", await import(/* @vite-ignore */ worker));
  });

  it("reads a PDF's text", async () => {
    const read: Attachment[] = [];
    expect(await readAttachments([pdf("Total due 42")], { onRead: (a) => read.push(a) })).toEqual([]);
    expect(read.map((a) => [a.kind, a.text])).toEqual([["pdf", "Total due 42"]]);
  });

  it("sends a scanned PDF to a model that sees when the chosen one can't", async () => {
    const read: Attachment[] = [];
    expect(await readAttachments([pdf("")], { images: false, onRead: (a) => read.push(a) })).toEqual([
      "doc.pdf is a scanned PDF with no text. Pick a model marked Images to read its pages.",
    ]);
    expect(read).toEqual([]);
  });
});

describe("videos", () => {
  const clip = new File([new Uint8Array(8)], "clip.mp4", { type: "video/mp4" });

  it("sends a model to the picker when it can't take the file", async () => {
    const errors = await readAttachments([clip, new File([new Uint8Array(8)], "shot.png", { type: "image/png" })], { images: false, video: false, onRead: () => {} });
    expect(errors.sort()).toEqual([
      "clip.mp4: this model can't watch videos. Pick a model marked Video in the model picker.",
      "shot.png: this model can't read images. Pick a model marked Images in the model picker.",
    ]);
    // Where videos aren't taken at all (Code), it says so instead of pointing at the picker.
    expect(await readAttachments([clip], { onRead: () => {} })).toEqual(["clip.mp4: videos can be attached in chats only."]);
  });

  const video = (id: string, size: number): Attachment => ({ id, name: `${id}.mp4`, size, kind: "video", text: "", truncated: false, duration: 30 });

  it("goes as a video part to a model that watches videos, and as a note to one that doesn't", () => {
    const m = { content: "What happens?", attachments: [{ ...video("a", 10), dataUrl: "data:video/mp4;base64,AA" }] };
    expect(messageContent(m, { video: true })).toEqual([
      { type: "video_url", video_url: { url: "data:video/mp4;base64,AA" } },
      { type: "text", text: "What happens?" },
    ]);
    const note = messageContent(m, { video: false });
    expect(note).toMatch(/^<video name="a.mp4" seconds="30">\(the model answering now can't watch videos/);
    expect(note).toMatch(/What happens\?$/);
    // A clip this browser didn't put back is named, not silently dropped.
    expect(messageContent({ content: "Again?", attachments: [video("b", 10)] }, { video: true })).toMatch(/isn't sent this time/);
  });

  it("puts videos back newest first, up to the per-request size", async () => {
    const half = MAX_VIDEO_BYTES_PER_REQUEST / 2 + 1;
    await putFullText("old", "data:video/mp4;base64,OLD");
    await putFullText("new", "data:video/mp4;base64,NEW");
    const msg = (a: Attachment) => ({ id: a.id, role: "user" as const, content: "", attachments: [a] });
    const [older, newer] = await withVideos([msg(video("old", half)), msg(video("new", half))]);
    expect(newer.attachments?.[0].dataUrl).toBe("data:video/mp4;base64,NEW");
    expect(older.attachments?.[0].dataUrl).toBeUndefined();
  });
});
