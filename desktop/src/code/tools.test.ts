import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { Snapshots } from "./snapshots";
import { editFile, globTool, grepTool, listDir, projectInstructions, readFileTool, runCommand, writeFileTool, type Project } from "./tools";

let p: Project;
beforeEach(() => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-code-")));
  mkdirSync(path.join(root, "src"));
  writeFileSync(path.join(root, "src", "a.ts"), "export const a = 1;\nexport const b = 2;\n");
  writeFileSync(path.join(root, "README.md"), "# hi\n");
  p = { root, network: false };
});

describe("file tools", () => {
  it("reads, lists, globs and greps inside the project", async () => {
    expect((await readFileTool(p, { path: "src/a.ts" })).output).toContain("1\texport const a = 1;");
    expect((await listDir(p, {})).output).toBe("src/\nREADME.md");
    expect((await globTool(p, { pattern: "**/*.ts" })).output).toBe(path.join("src", "a.ts"));
    expect((await grepTool(p, { pattern: "const b" })).output).toContain("a.ts:2:");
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
  it("stops at the timeout", async () => {
    const r = await runCommand(p, { command: "sleep 5", timeout_ms: 1000 });
    expect(r.output).toContain("timed out");
  });
  it.runIf(process.platform === "darwin")("can't write outside the project on macOS", async () => {
    const target = path.join(os.homedir(), `ngtr-sandbox-test-${process.pid}`);
    const r = await runCommand(p, { command: `echo x > "${target}"` });
    expect(r.exitCode).not.toBe(0);
    expect(existsSync(target)).toBe(false);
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
