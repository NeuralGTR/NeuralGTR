// @vitest-environment node
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type * as Files from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, expect, it, vi } from "vitest";

/** What another program does between the look at a file and its opening. The file system itself is the real one. */
const meanwhile = vi.hoisted(() => ({ does: () => undefined as void }));
vi.mock("node:fs/promises", async (real) => {
  const fs = await real<typeof Files>();
  return { ...fs, open: (...a: Parameters<typeof fs.open>) => (meanwhile.does(), fs.open(...a)) };
});

const { pageFile, readPageFile } = await import("./page-files");

const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-page-files-")));
const root = path.join(base, "site");
beforeAll(() => {
  for (const name of ["index.html", "app.js", "a page.html", "config/credentials.json", "app.js.map", "notes.md", "key.pem", "LICENSE", ".env", ".git/hooks.js", "docs/.cache/a.html", "docs/.cache/a.js", "docs/.cache/.b/c.js", "docs/b.js", "data.json"]) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), "words");
  }
  mkdirSync(path.join(base, "site-2"));
  for (const name of ["secret.html", "site-2/secret.html"]) writeFileSync(path.join(base, name), "secret");
  if (process.platform !== "win32") {
    symlinkSync(path.join(base, "secret.html"), path.join(root, "out.html"));
    symlinkSync(path.join(root, "data.json"), path.join(root, "data.js"));
  }
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

// What the user opened, what that page asks for, and the kind it gets. The same cases as web_pages.rs has.
it.each([
  ["index.html", "index.html", "text/html"],
  ["index.html", "a page.html", "text/html"],
  ["index.html", "app.js", "text/javascript"],
  ["index.html", "docs/b.js", "text/javascript"],
  ["index.html", "config/credentials.json", null],
  ["index.html", "app.js.map", null],
  ["index.html", "notes.md", null],
  ["index.html", "key.pem", null],
  ["index.html", "LICENSE", null],
  ["index.html", ".env", null],
  ["index.html", ".git/hooks.js", null],
  ["index.html", "docs/.cache/a.js", null],
  ["docs/.cache/a.html", "docs/.cache/a.js", "text/javascript"],
  ["docs/.cache/a.html", "docs/.cache/.b/c.js", null],
  ["docs/.cache/a.html", "docs/b.js", "text/javascript"],
  ["docs/.cache/a.html", ".git/hooks.js", null],
  ["data.json", "data.json", "application/json"],
  ["data.json", "config/credentials.json", null],
  ["nothing.html", ".git/hooks.js", null],
  // Out of the project, or no file.
  ["index.html", "../secret.html", null],
  ["index.html", "docs/../../secret.html", null],
  ["index.html", "../site-2/secret.html", null],
  ["index.html", "/etc/hosts", null],
  ["index.html", "docs", null],
  ["index.html", "docs/", null],
  ["index.html", "nothing.html", null],
  ["index.html", "index.html\0.js", null],
  ["index.html", "", null],
  // Links are what they lead to.
  ["index.html", "out.html", null],
  ["out.html", "out.html", null],
  ["index.html", "data.js", null],
])("a page opened with %s that asks for %s gets %s", async (first, asked, kind) => {
  expect((await pageFile(root, first, asked))?.kind ?? null).toBe(kind);
});

it("gives what is in it", async () => {
  const f = (await readPageFile(root, "index.html", "app.js"))!;
  expect([f.kind, f.size, Buffer.concat(await f.bytes.toArray()).toString()]).toEqual(["text/javascript", 5, "words"]);
  expect(await readPageFile(root, "index.html", ".env")).toBeNull();
});

it.skipIf(process.platform === "win32")("doesn't follow a link that comes in the place of a file or its folder meanwhile", async () => {
  const [outside, folder] = [path.join(base, "site-2"), path.join(root, "moving")];
  mkdirSync(folder);
  writeFileSync(path.join(folder, "secret.html"), "words");
  for (const swapped of [folder, path.join(folder, "secret.html")]) {
    meanwhile.does = () => {
      renameSync(swapped, `${swapped}.old`);
      symlinkSync(swapped === folder ? outside : path.join(outside, "secret.html"), swapped);
    };
    expect(await readPageFile(root, "index.html", "moving/secret.html"), swapped).toBeNull();
    meanwhile.does = () => undefined;
    rmSync(swapped);
    renameSync(`${swapped}.old`, swapped);
  }
  const f = await readPageFile(root, "index.html", "moving/secret.html");
  expect(Buffer.concat(await f!.bytes.toArray()).toString()).toBe("words");
});
