import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { doorFolder, openDoor } from "../handover/door";

import { pickFormatter } from "./format";
import { computerPolicy, projectPolicy } from "./rules";
import { Snapshots } from "./snapshots";
import {
  backgroundEnded,
  type BackgroundState,
  backgroundTransition,
  editFile,
  gitBlame,
  gitCommit,
  gitCommitTool,
  gitDiff,
  gitStatus,
  globTool,
  grepTool,
  listDir,
  networkOffReady,
  outlineTool,
  type Project,
  projectChecks,
  projectInstructions,
  readBackground,
  readFilesTool,
  readFileTool,
  run,
  runCommand,
  sandboxArgv,
  sandboxAvailable,
  sandboxKnown,
  setUpNetworkOff,
  showArtifact,
  statusNote,
  stopAllBackground,
  useRipgrep,
  useSandboxHelper,
  writeFileTool,
  writeMedia,
} from "./tools";

let p: Project;
beforeEach(() => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-code-")));
  mkdirSync(path.join(root, "src"));
  writeFileSync(path.join(root, "src", "a.ts"), "export const a = 1;\nexport const b = 2;\n");
  writeFileSync(path.join(root, "README.md"), "# hi\n");
  p = { root, network: false };
});

describe("running a program", () => {
  it("ends with the program's exit when it quits without reading its input (EPIPE on stdin)", async () => {
    const r = await run("true", [], { cwd: os.tmpdir(), env: { PATH: process.env.PATH ?? "" }, timeoutMs: 10_000, input: "x".repeat(8_000_000) });
    expect(r.code).toBe(0);
  });
});

/** A PDF with one line of text on each page (none for ""). */
function pdfOf(...pages: string[]): string {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...pages.flatMap((text, i) => {
      const draw = text ? `BT /F1 12 Tf 20 100 Td (${text}) Tj ET` : "";
      return [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`];
    }),
  ];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const start = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return start;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  return `${out}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

describe("file tools", () => {
  it("reads, lists, globs and greps inside the project", async () => {
    expect((await readFileTool(p, { path: "src/a.ts" })).output).toContain("1\texport const a = 1;");
    expect((await listDir(p, {})).output).toBe("src/\nREADME.md");
    expect((await globTool(p, { pattern: "**/*.ts" })).output).toBe(path.join("src", "a.ts"));
    expect((await grepTool(p, { pattern: "const b" })).output).toContain("a.ts:2:");
  });
  it("opens a picture as the picture, a PDF as its text by page, and says why when it can't", async () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    writeFileSync(path.join(p.root, "shot.PNG"), Buffer.from(png, "base64"));
    writeFileSync(path.join(p.root, "fake.png"), "not a picture");
    writeFileSync(path.join(p.root, "notes.pdf"), pdfOf("Hello page one", "Total 42"));
    writeFileSync(path.join(p.root, "scan.pdf"), pdfOf("", ""));
    writeFileSync(path.join(p.root, "fake.pdf"), "not a PDF");
    const shot = await readFileTool(p, { path: "shot.PNG" });
    expect(shot.image).toMatch(/^data:image\/jpeg;base64,/);
    await expect(readFileTool(p, { path: "fake.png" })).rejects.toThrow(/isn't an image that can be read/);
    const pdf = await readFileTool(p, { path: "notes.pdf" });
    expect(pdf.output).toMatch(/--- page 1 of 2 ---[^]*Hello page one[^]*--- page 2 of 2 ---[^]*Total 42/);
    expect((await readFileTool(p, { path: "notes.pdf", offset: 5, limit: 1 })).output).toContain("Total 42");
    await expect(readFileTool(p, { path: "scan.pdf" })).rejects.toThrow(/scanned PDF/);
    await expect(readFileTool(p, { path: "fake.pdf" })).rejects.toThrow(/isn't a PDF that can be read/);
    // Several at once: PDFs as text, a picture sent to read_file instead.
    const many = (await readFilesTool(p, { files: [{ path: "notes.pdf" }, { path: "shot.PNG" }] })).output;
    expect(many).toMatch(/==> notes\.pdf <==[^]*Total 42[^]*==> shot\.PNG <==\nError: This is a picture/);
  });
  // The same answers with the bundled ripgrep (npm run ripgrep; CI fetches it) and with the search used where there is none.
  const bundled = path.join(import.meta.dirname, "..", "..", "build", "bin", process.platform === "win32" ? "rg.exe" : "rg");
  describe.each([["ripgrep", bundled] as const, ["the built-in search", null] as const])("grep with %s", (_name, rg) => {
    const has = rg ? existsSync(rg) : !["/opt/homebrew/bin/rg", "/usr/local/bin/rg", "/usr/bin/rg"].some((f) => existsSync(f));
    beforeEach(() => useRipgrep(rg));
    afterEach(() => useRipgrep(null));
    const slash = (r: { output: string }) => r.output.split("\\").join("/");

    it.runIf(has)("searches a folder, one file, and by glob from the folder searched", async () => {
      mkdirSync(path.join(p.root, "src", "lib"));
      writeFileSync(path.join(p.root, "src", "lib", "b.ts"), "const b = 3;\n");
      writeFileSync(path.join(p.root, "src", "lib", "b.md"), "const b = 4;\n");
      expect(slash(await grepTool(p, { pattern: "const b", path: "src/a.ts" }))).toBe("src/a.ts:2:export const b = 2;");
      expect(slash(await grepTool(p, { pattern: "const b", glob: "src/**/*.ts" })).split("\n").sort()).toEqual(["src/a.ts:2:export const b = 2;", "src/lib/b.ts:1:const b = 3;"]);
      expect(slash(await grepTool(p, { pattern: "const b", path: "src", glob: "lib/*.ts" }))).toBe("src/lib/b.ts:1:const b = 3;");
      expect(slash(await grepTool(p, { pattern: "const b", path: "src/lib", glob: "!*.md" }))).toBe("src/lib/b.ts:1:const b = 3;");
    });
    it.runIf(has)("takes look-around and (?i), which only one of the two engines knows", async () => {
      expect(slash(await grepTool(p, { pattern: "const (?!a)\\w" }))).toBe("src/a.ts:2:export const b = 2;");
      expect(slash(await grepTool(p, { pattern: "(?i)CONST B" }))).toBe("src/a.ts:2:export const b = 2;");
    });
    it.runIf(has)("says when nothing was searched, and never calls a failed search 'No matches'", async () => {
      expect((await grepTool(p, { pattern: "zzz" })).output).toBe("No matches.");
      expect((await grepTool(p, { pattern: "const", glob: "*.py" })).output).toMatch(/^No files matched the glob \*\.py/);
      await expect(grepTool(p, { pattern: "const", path: "nope" })).rejects.toThrow(/No such file or folder: nope/);
      await expect(grepTool(p, { pattern: "const (" })).rejects.toThrow(/not a valid regular expression/);
      await expect(grepTool(p, { pattern: "" })).rejects.toThrow(/pattern is required/);
      await expect(grepTool(p, { pattern: "const", path: "../" })).rejects.toThrow(/outside/);
    });
    it.runIf(has)("leaves dependencies out", async () => {
      mkdirSync(path.join(p.root, "node_modules", "pkg"), { recursive: true });
      writeFileSync(path.join(p.root, "node_modules", "pkg", "x.ts"), "const b = 9;\n");
      expect(slash(await grepTool(p, { pattern: "const b" }))).toBe("src/a.ts:2:export const b = 2;");
      expect(slash(await grepTool(p, { pattern: "const b", path: "node_modules/pkg" }))).toBe("node_modules/pkg/x.ts:1:const b = 9;");
    });
  });
  it("reads several files in one call, each under its header, with a failing one reported in place", async () => {
    const r = await readFilesTool(p, { files: [{ path: "src/a.ts", offset: 2, limit: 1 }, { path: "nope.ts" }, { path: "../x" }, { path: "README.md" }] });
    expect(r.output.split("\n\n")).toEqual([
      "==> src/a.ts <==\n2\texport const b = 2;\n[1 more lines; read on with offset 3]",
      expect.stringMatching(/^==> nope\.ts <==\nError: No such file/),
      expect.stringMatching(/^==> \.\.\/x <==\nError: .*outside/),
      "==> README.md <==\n1\t# hi\n2\t",
    ]);
    await expect(readFilesTool(p, { files: [] })).rejects.toThrow(/files is required/);
    await expect(readFilesTool(p, { files: Array.from({ length: 21 }, () => ({ path: "README.md" })) })).rejects.toThrow(/At most 20/);
  });
  it("lists folders to a depth, opening neither dependencies nor builds", async () => {
    mkdirSync(path.join(p.root, "src", "lib"));
    writeFileSync(path.join(p.root, "src", "lib", "x.ts"), "");
    mkdirSync(path.join(p.root, "node_modules", "pkg"), { recursive: true });
    expect((await listDir(p, { depth: 3 })).output).toBe("node_modules/\nsrc/\n  lib/\n    x.ts\n  a.ts\nREADME.md");
    expect((await listDir(p, { depth: 99, path: "src" })).output).toBe("lib/\n  x.ts\na.ts");
  });
  it("outlines a file with line numbers, and says when it can't", async () => {
    expect((await outlineTool(p, { path: "src/a.ts" })).output).toBe("src/a.ts (3 lines)\n1: export const a = 1;\n2: export const b = 2;");
    writeFileSync(path.join(p.root, "data.bin"), "x");
    await expect(outlineTool(p, { path: "data.bin" })).rejects.toThrow(/No outline/);
  });
  it("edits and writes, reporting before and after", async () => {
    const r = await editFile(p, { path: "src/a.ts", old_string: "a = 1", new_string: "a = 3" });
    expect(r.edit?.before).toContain("a = 1");
    expect(readFileSync(path.join(p.root, "src/a.ts"), "utf8")).toContain("a = 3");
    await writeFileTool(p, { path: "new/dir/x.txt", content: "x" });
    expect(readFileSync(path.join(p.root, "new/dir/x.txt"), "utf8")).toBe("x");
  });
  it("refuses paths and symlinks that lead outside", async () => {
    await expect(readFileTool(p, { path: "../x" })).rejects.toThrow(/outside/);
    const outside = mkdtempSync(path.join(os.tmpdir(), "ngtr-out-"));
    writeFileSync(path.join(outside, "secret"), "s");
    symlinkSync(outside, path.join(p.root, "link"));
    await expect(readFileTool(p, { path: "link/secret" })).rejects.toThrow(/outside/);
    await expect(writeFileTool(p, { path: "link/new", content: "x" })).rejects.toThrow(/outside/);
    await expect(globTool(p, { pattern: "../*" })).rejects.toThrow();
  });
  it("follows links for a file in folders that don't exist yet, and refuses a link to nothing", async () => {
    // As a project's folder usually is: the same path with its links followed.
    const root = realpathSync(p.root);
    const outside = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-out-")));
    symlinkSync(outside, path.join(root, "away"), "junction");
    symlinkSync(path.join(outside, "none"), path.join(root, "nothing"), "junction");
    await expect(writeFileTool({ ...p, root }, { path: "away/new/file", content: "x" })).rejects.toThrow(/outside/);
    await expect(writeFileTool({ ...p, root }, { path: "nothing", content: "x" })).rejects.toThrow(/link/);
    await expect(writeFileTool({ ...p, root }, { path: "nothing/new/file", content: "x" })).rejects.toThrow(/link/);
    expect(readdirSync(outside)).toEqual([]);
  });
});

describe("write_media", () => {
  it("saves a made picture or video inside the project, and refuses other types, bad data and paths outside", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");
    const cases: [string, string, RegExp][] = [
      ["media/fox-ab12.png", png, /Saved media\/fox-ab12\.png/],
      ["clip.mp4", Buffer.from("mp4").toString("base64"), /Saved clip\.mp4/],
      ["run.sh", png, /Only pictures/],
      ["a.png", "not base64!", /isn't base64/],
      ["a.png", "", /empty/],
      ["../outside.png", png, /outside/],
    ];
    for (const [file, data, want] of cases) {
      const got = await writeMedia(p, { path: file, data }).then(
        (r) => r.output,
        (e: Error) => e.message,
      );
      expect(got, file).toMatch(want);
    }
    expect(readFileSync(path.join(p.root, "media", "fox-ab12.png")).toString("base64")).toBe(png);
  });
});

describe("show_artifact", () => {
  it("shares pages, documents, diagrams and pictures inside the project, and refuses the rest", async () => {
    writeFileSync(path.join(p.root, "chart.html"), "<p>hi</p>");
    writeFileSync(path.join(p.root, "dot.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    writeFileSync(path.join(p.root, "run.sh"), "echo");
    writeFileSync(path.join(p.root, "big.md"), "x".repeat(1_000_001));
    const cases: [string, string | RegExp][] = [
      ["chart.html", "html:<p>hi</p>"],
      ["README.md", "markdown:# hi\n"],
      ["dot.png", "image:data:image/png;base64,iVBORw=="],
      ["run.sh", /Only \.html/],
      ["missing.svg", /No such file/],
      ["big.md", /at most 1 MB/],
      ["../outside.html", /outside/],
    ];
    for (const [file, want] of cases) {
      const got = await showArtifact(p, { path: file }).then(
        (r) => `${r.artifact?.lang}:${r.artifact?.content}`,
        (e: Error) => e.message,
      );
      if (typeof want === "string") expect(got, file).toBe(want);
      else expect(got, file).toMatch(want);
    }
    const r = await showArtifact(p, { path: "./chart.html", title: "  Sales chart " });
    expect(r.artifact).toMatchObject({ title: "Sales chart", path: "chart.html" });
    expect(r.output).toContain("Sales chart");
    expect(r.output).not.toContain("<p>hi</p>");
  });
});

describe("git_diff refs", () => {
  const sh = (...args: string[]) => execFileSync("git", args, { cwd: p.root, encoding: "utf8" }).trim();
  beforeEach(() => {
    sh("init", "-q", "-b", "main");
    sh("config", "user.email", "t@example.com");
    sh("config", "user.name", "T");
    sh("config", "commit.gpgsign", "false");
    sh("add", "-A");
    sh("commit", "-qm", "first");
    sh("switch", "-qc", "feature");
    writeFileSync(path.join(p.root, "src", "a.ts"), "export const a = 10;\nexport const b = 2;\n");
    sh("commit", "-qam", "Make a ten");
  });

  it("shows a commit, a branch range and a stat; refuses anything that could be an option", async () => {
    const id = sh("rev-parse", "--short", "HEAD");
    const commit = (await gitDiff(p, { ref: id })).output;
    expect(commit).toContain("Make a ten");
    expect(commit).toContain("+export const a = 10;");
    expect((await gitDiff(p, { ref: "main...feature" })).output).toContain("-export const a = 1;");
    expect((await gitDiff(p, { ref: "main..HEAD", stat: true })).output).toMatch(/src\/a\.ts \| 2 \+-/);
    // The folder against a branch, and with nothing uncommitted, no changes.
    expect((await gitDiff(p, { ref: "feature" })).output).toBe("No changes.");
    expect((await gitDiff(p, {})).output).toBe("No changes.");
    for (const ref of ["--output=/tmp/x", "-p", "main;rm", "a b", "main....x", "$(id)"]) await expect(gitDiff(p, { ref })).rejects.toThrow(/isn't a commit/);
  });
});

describe("everything uncommitted, as Changes shows it", () => {
  const sh = (...args: string[]) => execFileSync("git", args, { cwd: p.root, encoding: "utf8" }).trim();
  const setUp = () => {
    sh("init", "-q", "-b", "main");
    sh("config", "user.email", "t@example.com");
    sh("config", "user.name", "T");
    sh("config", "commit.gpgsign", "false");
  };
  const named = async () => [...(await gitDiff(p, { everything: true })).output.matchAll(/^diff --git a\/(.+) b\//gm)].map((m) => m[1]).sort();

  it("lists exactly the files Commit all takes, and leaves the user's staging as it was", async () => {
    setUp();
    writeFileSync(path.join(p.root, "gone.txt"), "old\n");
    writeFileSync(path.join(p.root, ".gitignore"), "ignored.txt\n");
    sh("add", "-A");
    sh("commit", "-qm", "first");
    writeFileSync(path.join(p.root, "src", "a.ts"), "export const a = 2;\n");
    writeFileSync(path.join(p.root, "staged.txt"), "staged\n");
    sh("add", "staged.txt");
    writeFileSync(path.join(p.root, "new.txt"), "secret\n");
    writeFileSync(path.join(p.root, "ignored.txt"), "x\n");
    rmSync(path.join(p.root, "gone.txt"));
    const status = sh("status", "--porcelain");
    const shown = await named();
    expect(shown).toEqual(["gone.txt", "new.txt", "src/a.ts", "staged.txt"]);
    expect(sh("status", "--porcelain")).toBe(status);
    expect(readdirSync(path.join(p.root, ".git")).filter((f) => f.startsWith("neuralgtr-index"))).toEqual([]);
    await gitCommit(p, "All of it");
    expect(sh("show", "--name-only", "--format=", "HEAD").split("\n").sort()).toEqual(shown);
    expect((await gitDiff(p, { everything: true })).output).toBe("No changes.");
  });

  it("shows the files of a repository without commits, and says when there is none", async () => {
    expect((await gitDiff(p, { everything: true })).output).toContain("not a git repository");
    setUp();
    expect(await named()).toContain("src/a.ts");
  });
});

describe("git tools", () => {
  const sh = (...args: string[]) => execFileSync("git", args, { cwd: p.root, encoding: "utf8" }).trim();
  beforeEach(() => {
    sh("init", "-q", "-b", "main");
    sh("config", "user.email", "t@example.com");
    sh("config", "user.name", "Tess");
    sh("config", "commit.gpgsign", "false");
    sh("add", "-A");
    sh("commit", "-qm", "first");
  });

  it("git_commit with paths commits only those files, leaving other staged changes out", async () => {
    writeFileSync(path.join(p.root, "src", "a.ts"), "export const a = 2;\n");
    writeFileSync(path.join(p.root, "README.md"), "# staged by the user\n");
    writeFileSync(path.join(p.root, "new.ts"), "export {};\n");
    sh("add", "README.md");
    const r = await gitCommitTool(p, { message: "Change a", paths: ["src/a.ts", "new.ts"] });
    expect(r.exitCode).toBe(0);
    expect(sh("show", "--name-only", "--format=", "HEAD").split("\n").sort()).toEqual(["new.ts", "src/a.ts"]);
    // The user's staged README is still staged, not committed.
    expect(sh("diff", "--cached", "--name-only")).toBe("README.md");
  });

  it.runIf(process.platform !== "win32")("git_commit runs the pre-commit hook and says what to do when it fails", async () => {
    const hook = path.join(p.root, ".git", "hooks", "pre-commit");
    writeFileSync(hook, "#!/bin/sh\necho 'lint failed: a.ts' >&2\nexit 1\n", { mode: 0o755 });
    writeFileSync(path.join(p.root, "src", "a.ts"), "export const a = 3;\n");
    const r = await gitCommitTool(p, { message: "Change a" });
    expect(r.exitCode).not.toBe(0);
    expect(r.output).toContain("lint failed: a.ts");
    expect(r.output).toContain("The commit didn't happen");
    expect(r.output).toContain("Never skip the hooks with --no-verify");
    expect(sh("log", "--format=%s")).toBe("first");
  });

  it("git_status names a merge's conflicts and how to finish it", async () => {
    sh("switch", "-qc", "other");
    writeFileSync(path.join(p.root, "src", "a.ts"), "export const a = 'other';\n");
    sh("commit", "-qam", "other side");
    sh("switch", "-q", "main");
    writeFileSync(path.join(p.root, "src", "a.ts"), "export const a = 'main';\n");
    sh("commit", "-qam", "main side");
    expect(() => sh("merge", "other")).toThrow();
    const out = (await gitStatus(p)).output;
    expect(out).toMatch(/^## main\nUU src\/a\.ts/);
    expect(out).toContain("A merge is in progress and stopped on conflicts.");
    expect(out).toContain("Files with conflicts: src/a.ts.");
    expect(out).toContain("finish with `git commit`, or ask the user before giving up with `git merge --abort`");
    // With nothing in progress, nothing is added.
    sh("merge", "--abort");
    expect((await gitStatus(p)).output).toBe("## main");
  });

  it.each<[string, string, string[], RegExp | null]>([
    ["a clean tree", "## main", [], null],
    ["a rebase stopped on a conflict", "## HEAD (no branch)\nUU lib/x.py\nAA new.py", ["rebase-merge"], /A rebase is in progress and stopped on conflicts\.\nFiles with conflicts: lib\/x\.py, new\.py\.[\s\S]*`git rebase --continue`, or ask the user before giving up with `git rebase --abort`/],
    ["a cherry-pick with every conflict resolved", "## main\nM  a.ts", ["CHERRY_PICK_HEAD"], /^A cherry-pick is in progress and stopped\.\nWhen every file is resolved, finish with `git cherry-pick --continue`/],
    ["a bisect", "## main", ["BISECT_LOG"], /End it with `git bisect reset` when you are done\.$/],
  ])("statusNote: %s", (_name, short, ops, note) => {
    const out = statusNote(short, ops);
    if (note) expect(out).toMatch(note);
    else expect(out).toBe("");
  });

  it("git_blame shows who changed each line and in which commit", async () => {
    writeFileSync(path.join(p.root, "src", "a.ts"), "export const a = 1;\nexport const b = 20;\n");
    sh("commit", "-qam", "Make b twenty");
    const id = sh("rev-parse", "--short", "HEAD");
    const out = (await gitBlame(p, { path: "src/a.ts", start: 2, end: 2 })).output;
    expect(out.split("\n")).toHaveLength(1);
    expect(out).toMatch(new RegExp(`^${id}\\w* \\(Tess \\d{4}-\\d{2}-\\d{2} +2\\) export const b = 20;$`));
    await expect(gitBlame(p, { path: "../outside.ts" })).rejects.toThrow(/outside the project/);
  });

  it("glob leaves out what .gitignore ignores, and keeps it outside a repository", async () => {
    mkdirSync(path.join(p.root, "out"));
    writeFileSync(path.join(p.root, "out", "gen.ts"), "x\n");
    writeFileSync(path.join(p.root, "src", "secret.local.ts"), "x\n");
    writeFileSync(path.join(p.root, ".gitignore"), "out/\n*.local.ts\n");
    expect((await globTool(p, { pattern: "**/*.ts" })).output).toBe("src/a.ts");
    rmSync(path.join(p.root, ".git"), { recursive: true, force: true });
    expect((await globTool(p, { pattern: "**/*.ts" })).output.split("\n")).toEqual(["out/gen.ts", "src/a.ts", "src/secret.local.ts"]);
  });
});

describe("project checks", () => {
  it("reads the commands from the project's own files, with its package manager, and never follows a link out", async () => {
    expect(await projectChecks(p)).toBeNull();
    writeFileSync(path.join(p.root, "package.json"), JSON.stringify({ scripts: { test: "vitest run", dev: "vite" } }));
    writeFileSync(path.join(p.root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    expect(await projectChecks(p)).toBe("- `pnpm test` (vitest run)");
    const outside = mkdtempSync(path.join(os.tmpdir(), "ngtr-out-"));
    writeFileSync(path.join(outside, "Cargo.toml"), "[package]\n");
    symlinkSync(path.join(outside, "Cargo.toml"), path.join(p.root, "Cargo.toml"));
    expect(await projectChecks(p)).not.toContain("cargo");
  });
});

describe("project instructions", () => {
  it("reads AGENTS.md, then your own .neuralgtr/AGENTS.local.md under its own heading", async () => {
    expect(await projectInstructions(p)).toBeNull();
    mkdirSync(path.join(p.root, ".neuralgtr"));
    writeFileSync(path.join(p.root, ".neuralgtr", "AGENTS.local.md"), "Use pnpm.\n");
    expect(await projectInstructions(p)).toMatch(/^\(No AGENTS\.md at the project root\.\)\n\n## The user's own instructions .*\n\nUse pnpm\.$/);
    writeFileSync(path.join(p.root, "AGENTS.md"), "# Rules\nRun npm test.\n");
    const text = (await projectInstructions(p)) ?? "";
    expect(text.startsWith("# Rules\nRun npm test.")).toBe(true);
    expect(text.indexOf("Use pnpm.")).toBeGreaterThan(text.indexOf("Run npm test."));
  });
  it("adds each other folder's own AGENTS.md under a heading naming it", async () => {
    const other = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-other-")));
    writeFileSync(path.join(other, "AGENTS.md"), "Use Go 1.25.\n");
    const text = (await projectInstructions({ ...p, folders: [other] })) ?? "";
    expect(text).toMatch(/^\(No AGENTS\.md at the project root\.\)\n\n## .*AGENTS\.md \(for files in .*\)\n\nUse Go 1\.25\.$/);
  });
  it("never follows a link out of the project", async () => {
    const outside = mkdtempSync(path.join(os.tmpdir(), "ngtr-out-"));
    writeFileSync(path.join(outside, "secret"), "s3cret");
    mkdirSync(path.join(p.root, ".neuralgtr"));
    symlinkSync(path.join(outside, "secret"), path.join(p.root, ".neuralgtr", "AGENTS.local.md"));
    symlinkSync(path.join(outside, "secret"), path.join(p.root, "AGENTS.md"));
    expect(await projectInstructions(p)).toBeNull();
  });
});

describe("commands", () => {
  it("runs in the project and reports the exit code", async () => {
    const r = await runCommand(p, { command: "echo hi && pwd && exit 3" });
    expect(r.output).toContain("hi");
    expect(r.output).toContain(p.root);
    expect(r.exitCode).toBe(3);
  });
  afterEach(() => stopAllBackground());
  it("moves a command still running at its timeout to the background, and reports its end once", async () => {
    const r = await runCommand(p, { command: "echo started; sleep 1.5; echo finished; exit 4", timeout_ms: 1000 });
    expect(r.output).toContain("started");
    const id = /moved to the background as (bg\d+)/.exec(r.output)?.[1];
    expect(id).toBeDefined();
    expect(r.exitCode).toBeUndefined();
    expect(backgroundEnded(p)).toEqual([]);
    await new Promise((done) => setTimeout(done, 1500));
    expect(backgroundEnded(p)).toEqual([`Background command ${id} (echo started; sleep 1.5; echo finished; exit 4) exited with code 4.`]);
    // Told once; its output stays readable.
    expect(backgroundEnded(p)).toEqual([]);
    expect((await readBackground(p, { id: id! })).output).toMatch(/finished\n\[exited with code 4\]/);
    // Another project hears nothing about it.
    expect(backgroundEnded({ root: "/elsewhere", network: false })).toEqual([]);
  });
  it("stops at the timeout when every background slot is taken", async () => {
    await Promise.all(Array.from({ length: 5 }, () => runCommand(p, { command: "sleep 30", timeout_ms: 1000 })));
    const r = await runCommand(p, { command: "sleep 30", timeout_ms: 1000 });
    expect(r.output).toContain("timed out after 1 s");
    expect(r.exitCode).toBe(-1);
  });
  // The project's sandbox setting (docs/product/code.md#turning-the-sandbox-on-or-off): off unless turned on.
  it.runIf(process.platform === "darwin").each<[string, boolean | undefined, boolean]>([
    ["off by default", undefined, true],
    ["turned on", true, false],
    ["off", false, true],
  ])("writing outside the project on macOS, sandbox %s", async (_name, sandbox, writes) => {
    const target = path.join(os.homedir(), `ngtr-sandbox-test-${process.pid}-${String(sandbox)}`);
    try {
      const r = await runCommand({ ...p, ...(sandbox === undefined ? {} : { sandbox }) }, { command: `echo x > "${target}"` });
      expect(r.exitCode === 0).toBe(writes);
      expect(existsSync(target)).toBe(writes);
    } finally {
      rmSync(target, { force: true });
    }
  });
});

describe("background command lifecycle", () => {
  const running: BackgroundState = { status: "running" };
  const exited: BackgroundState = { status: "exited", code: 2, told: false };
  const told: BackgroundState = { status: "exited", code: 2, told: true };
  it.each([
    ["exit while running", running, { type: "exit", code: 2 }, exited],
    ["a second exit keeps the first code", exited, { type: "exit", code: -1 }, exited],
    ["told after it exited", exited, { type: "told" }, told],
    ["told while running does nothing", running, { type: "told" }, running],
    ["told twice does nothing", told, { type: "told" }, told],
  ] as const)("%s", (_name, from, event, to) => {
    const next = backgroundTransition(from, event);
    expect(next).toEqual(to);
    if (from === to) expect(next).toBe(from);
  });
});

describe("formatters", () => {
  const project = (files: Record<string, string>) => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-fmt-")));
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      writeFileSync(path.join(root, f), text, { mode: 0o755 });
    }
    return root;
  };
  const prettier = "node_modules/.bin/prettier";
  const ruff = ".venv/bin/ruff";
  it.each<[string, Record<string, string>, string, string | null]>([
    ["prettier with a config file", { ".prettierrc": "{}", [prettier]: "" }, "src/a.tsx", "prettier"],
    ["prettier from package.json", { "package.json": '{"prettier":{}}', [prettier]: "" }, "a.css", "prettier"],
    ["prettier installed but not configured", { "package.json": "{}", [prettier]: "" }, "a.ts", null],
    ["prettier configured but not installed in the project", { ".prettierrc": "{}" }, "a.ts", null],
    ["ruff from pyproject", { "pyproject.toml": "[tool.ruff]\nline-length = 120\n", [ruff]: "" }, "pkg/m.py", "ruff"],
    ["ruff from a sub-table", { "pyproject.toml": "[tool.ruff.lint]\n", [ruff]: "" }, "m.pyi", "ruff"],
    ["python without ruff config", { "pyproject.toml": "[project]\n", [ruff]: "" }, "m.py", null],
    ["a file no formatter covers", { ".prettierrc": "{}", [prettier]: "" }, "notes.txt", null],
  ])("%s", (_name, files, file, want) => {
    expect(pickFormatter(project(files), file)?.name ?? null).toBe(want);
  });
  const hasRustfmt = (() => {
    try {
      execFileSync("which", ["rustfmt"], { env: { PATH: `${process.env.PATH}:/opt/homebrew/bin:/usr/local/bin` } });
      return true;
    } catch {
      return false;
    }
  })();
  it.runIf(hasRustfmt)("gives rustfmt the crate's edition, and runs it only in a Cargo project", () => {
    const root = project({ "Cargo.toml": '[package]\nname = "x"\nedition = "2024"\n' });
    expect(pickFormatter(root, "src/main.rs")?.args).toEqual(["--edition", "2024"]);
    expect(pickFormatter(project({}), "main.rs")).toBeNull();
  });
});

describe("checkpoints", () => {
  it("restores changed, deleted and new files", async () => {
    const snaps = new Snapshots(mkdtempSync(path.join(os.tmpdir(), "ngtr-snaps-")));
    const id = await snaps.take(p.root, "before");
    writeFileSync(path.join(p.root, "src", "a.ts"), "changed");
    writeFileSync(path.join(p.root, "made.txt"), "new");
    execFileSync("rm", [path.join(p.root, "README.md")]);
    expect(await snaps.diffSince(p.root, id)).toContain("made.txt");
    await snaps.restore(p.root, id);
    expect(readFileSync(path.join(p.root, "src", "a.ts"), "utf8")).toContain("export const a = 1;");
    expect(existsSync(path.join(p.root, "made.txt"))).toBe(false);
    expect(readFileSync(path.join(p.root, "README.md"), "utf8")).toBe("# hi\n");
  });
  it("rewinds a folder that was empty at the checkpoint", async () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-empty-")));
    const snaps = new Snapshots(mkdtempSync(path.join(os.tmpdir(), "ngtr-snaps-")));
    const id = await snaps.take(root, "before");
    writeFileSync(path.join(root, "index.html"), "<p>x</p>");
    await snaps.restore(root, id);
    expect(existsSync(path.join(root, "index.html"))).toBe(false);
  });
});

// Runs only where this computer has a sandbox (macOS, or Linux with a working bubblewrap): the real one, not its arguments.
describe.runIf(sandboxAvailable())("commands in the sandbox", () => {
  it("write only inside the project, can't read secrets, and have no network unless it is on", async () => {
    const secret = path.join(os.homedir(), ".ssh");
    const hadSsh = existsSync(secret);
    const sp: Project = { ...p, sandbox: true, network: false };
    const outside = path.join(os.homedir(), `ngtr-outside-${process.pid}`);
    const inside = await runCommand(sp, { command: "echo hi > made.txt && cat made.txt" });
    expect(inside.output).toContain("hi");
    expect(readFileSync(path.join(p.root, "made.txt"), "utf8")).toBe("hi\n");
    const out = await runCommand(sp, { command: `touch ${JSON.stringify(outside)}` });
    expect(out.exitCode).not.toBe(0);
    expect(existsSync(outside)).toBe(false);
    if (hadSsh) expect((await runCommand(sp, { command: `ls -A ${JSON.stringify(secret)} | wc -l` })).output).toMatch(/^0\b|Operation not permitted/m);
    const net = await runCommand(sp, { command: "exec 3<>/dev/tcp/1.1.1.1/80 && echo connected", timeout_ms: 5000 });
    expect(net.output).not.toContain("connected");
  });
  it.skipIf(process.platform === "win32")("never see the way in for the other desktop app, whether they start before or after it opens", async () => {
    const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-home-")));
    onTestFinished(() => rmSync(home, { recursive: true, force: true }));
    const note = path.join(doorFolder(home), "door.json");
    for (const policy of [projectPolicy({ root: p.root, home, tmp: [], network: true }), computerPolicy(home)]) {
      const look = () => {
        const [program, args] = sandboxArgv(policy, ["/bin/sh", "-c", 'echo ready; read go; cat "$1" && echo seen; echo done', "sh", note]);
        const child = spawn(program, args, { stdio: ["pipe", "pipe", "ignore"] });
        let said = "";
        child.stdout!.on("data", (d) => (said += String(d)));
        const ended = new Promise((resolve) => child.on("close", resolve));
        return { ready: () => vi.waitFor(() => expect(said).toContain("ready"), 10_000), said: async () => (child.stdin!.end("go\n"), await ended, said) };
      };
      const before = look();
      await before.ready();
      const door = await openDoor(doorFolder(home));
      const after = look();
      await after.ready();
      expect(readFileSync(note, "utf8")).toContain("word");
      expect(await before.said()).toBe("ready\ndone\n");
      expect(await after.said()).toBe("ready\ndone\n");
      door.close();
    }
  });
  it("may write the project's other folders too (docs/product/code.md#projects-with-several-folders)", async () => {
    // Outside the temp folders, which commands may always write.
    const other = path.join(os.homedir(), `ngtr-other-${process.pid}`);
    mkdirSync(other, { recursive: true });
    onTestFinished(() => rmSync(other, { recursive: true, force: true }));
    const sp: Project = { ...p, sandbox: true, network: false, folders: [other] };
    const r = await runCommand(sp, { command: `echo hi > ${JSON.stringify(path.join(other, "made.txt"))}` });
    expect(r.exitCode).toBe(0);
    expect(readFileSync(path.join(other, "made.txt"), "utf8")).toBe("hi\n");
    // Without it in the project, the same write is refused.
    const r2 = await runCommand({ ...sp, folders: [] }, { command: `echo hi > ${JSON.stringify(path.join(other, "again.txt"))}` });
    expect(r2.exitCode).not.toBe(0);
  });
});

describe.skipIf(process.platform === "win32")("finding out whether there is a sandbox", () => {
  let dir: string;
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  /** The helper as Windows' computers have it. */
  const helper = (text: string) => {
    const file = path.join(dir, "ngtr-sandbox.exe");
    writeFileSync(file, text, { mode: 0o755 });
    Object.defineProperty(process, "platform", { ...platform, value: "win32" });
    useSandboxHelper(file);
  };
  const started = () => readFileSync(path.join(dir, "starts"), "utf8").trim().split("\n");
  beforeEach(() => {
    dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-known-")));
  });
  afterEach(() => {
    Object.defineProperty(process, "platform", platform);
    useSandboxHelper("");
    rmSync(dir, { recursive: true, force: true });
  });
  /** Takes a while for everything; network off is set up once `--setup` has run. */
  const SLOW = `#!/bin/sh
cd "$(dirname "$0")"
case "$1" in --status | --setup) echo "$1" ;; *) echo command ;; esac >> starts
sleep 0.3
case "$1" in --status) test -e set ;; --setup) touch set ;; esac
`;

  it("doesn't stand still for it, and what asks afterwards starts nothing", async () => {
    helper(SLOW);
    let turns = 0;
    const ticking = setInterval(() => turns++, 10);
    await Promise.all([sandboxKnown(), sandboxKnown()]);
    clearInterval(ticking);
    expect(turns).toBeGreaterThan(10);
    expect([sandboxAvailable(), networkOffReady()]).toEqual([true, false]);
    expect(started()).toEqual(["command", "--status"]);
  });

  it("goes by the old answer until setting up network off has given a new one", async () => {
    helper(SLOW);
    await sandboxKnown();
    const meanwhile = new Set<boolean>();
    const asking = setInterval(() => meanwhile.add(networkOffReady()), 10);
    const error = await setUpNetworkOff();
    clearInterval(asking);
    expect(error).toBeNull();
    expect([...meanwhile]).toEqual([false]);
    expect(networkOffReady()).toBe(true);
    expect(started()).toEqual(["command", "--status", "--setup", "--status"]);
  });

  it.each([
    ["can't start a command", "#!/bin/sh\nexit 1\n"],
    // The system refuses to start it, which Node throws on macOS.
    ["has a wrong format", "\x7fnot a program\n"],
  ])("says there is none when the helper %s", async (_what, text) => {
    helper(text);
    await sandboxKnown();
    expect(sandboxAvailable()).toBe(false);
  });
});
