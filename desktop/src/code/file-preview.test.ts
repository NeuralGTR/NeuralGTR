/** `code:preview-file` through the raw message the page sends, on real files. */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { expect, it, vi } from "vitest";

import { PREVIEW_BYTES, type PreviewAnswer } from "@/lib/documents/preview";

const ipc = vi.hoisted(() => ({ handlers: new Map<string, (e: unknown, arg?: unknown) => Promise<unknown>>() }));
vi.mock("../app-host/system", () => ({
  ipcMain: { handle: (channel: string, fn: (e: unknown, arg?: unknown) => Promise<unknown>) => ipc.handlers.set(channel, fn) },
  app: { getPath: () => os.tmpdir(), getPreferredSystemLanguages: () => ["en-US"], isPackaged: false },
}));

const { installFilePreview } = await import("./file-preview");
const { APP_ORIGIN } = await import("../policy");

const base = mkdtempSync(path.join(os.tmpdir(), "neuralgtr-preview-"));
const root = path.join(base, "project");
mkdirSync(path.join(root, "docs"), { recursive: true });
writeFileSync(path.join(base, "secret.txt"), "secret");
installFilePreview((id) => {
  if (id !== "p") throw new Error("This project isn't open any more. Open its folder again.");
  return { root, network: false };
});

type Reply = { ok: true; value: PreviewAnswer } | { ok: false; error: string };
const ask = (arg: unknown, url = `${APP_ORIGIN}/app/code`) => ipc.handlers.get("code:preview-file")!({ senderFrame: { url } }, arg) as Promise<Reply>;
const file = async (rel: string, since?: unknown) => {
  const r = await ask({ project: "p", path: rel, since });
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

it("sends a file's bytes and what it is, once until it changes", async () => {
  writeFileSync(path.join(root, "docs", "a.md"), "# Hi");
  const first = await file("docs/a.md");
  if (first.state !== "file") throw new Error(first.state);
  expect([first.kind, new TextDecoder().decode(first.data), first.size, first.cut]).toEqual(["markdown", "# Hi", 4, false]);
  expect(await file("docs/a.md", first.changed)).toEqual({ state: "unchanged" });
  expect((await file("docs/a.md", first.changed - 1)).state).toBe("file");
});

it("shows the beginning of long text, and refuses other files over their size and text that isn't", async () => {
  writeFileSync(path.join(root, "long.txt"), "x".repeat(PREVIEW_BYTES.text + 5));
  const long = await file("long.txt");
  expect(long.state === "file" && [long.data.length, long.cut]).toEqual([PREVIEW_BYTES.text, true]);
  writeFileSync(path.join(root, "big.pdf"), "");
  truncateSync(path.join(root, "big.pdf"), PREVIEW_BYTES.pdf + 1);
  expect(await file("big.pdf")).toEqual({ state: "none", why: "large", size: PREVIEW_BYTES.pdf + 1, limit: PREVIEW_BYTES.pdf });
  writeFileSync(path.join(root, "tool"), Buffer.from([1, 0, 2]));
  expect(await file("tool")).toMatchObject({ state: "none", why: "binary" });
});

it("reads nothing outside the project, by a path or a link, and only ordinary files", async () => {
  for (const p of ["../secret.txt", path.join(base, "secret.txt"), "docs/../../secret.txt", "a\0b"]) expect(await ask({ project: "p", path: p }), p).toMatchObject({ ok: false });
  if (process.platform !== "win32") {
    symlinkSync(path.join(base, "secret.txt"), path.join(root, "link.txt"));
    symlinkSync(base, path.join(root, "up"));
    expect(await ask({ project: "p", path: "link.txt" })).toEqual({ ok: false, error: "link.txt points outside the project folder." });
    expect(await ask({ project: "p", path: "up/secret.txt" })).toMatchObject({ ok: false });
    execFileSync("mkfifo", [path.join(root, "pipe.txt")]);
    expect(await ask({ project: "p", path: "pipe.txt" })).toEqual({ ok: false, error: "pipe.txt isn't a file." });
  }
  expect(await ask({ project: "p", path: "docs" })).toMatchObject({ ok: false });
  expect(await ask({ project: "p", path: "gone.txt" })).toEqual({ ok: false, error: "gone.txt doesn't exist." });
});

it("refuses another page, an unknown project and a message that isn't one", async () => {
  await expect(ask({ project: "p", path: "docs/a.md" }, "https://example.com/")).rejects.toThrow("Not allowed.");
  expect(await ask({ project: "q", path: "docs/a.md" })).toMatchObject({ ok: false });
  for (const junk of [null, "x", undefined]) expect(await ask(junk)).toMatchObject({ ok: false });
});
