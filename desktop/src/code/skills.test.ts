import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { commandBlock, commandText, deleteSkill, fillCommand, listAgents, exportSkill, frontMatter, runCommandFile, shellQuote, splitArgs, getSkill, installSkill, listCustom, nestedInstructions, saveSkill, skillFromFiles, skillTool } from "./skills";
import { readZip, writeZip } from "./zip";
import type { Project } from "./tools";

let p: Project;
let home: string;
const put = (abs: string, text: string) => {
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, text);
};

beforeEach(() => {
  const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-skills-")));
  p = { root: path.join(tmp, "proj"), network: false };
  home = path.join(tmp, "home");
  mkdirSync(p.root, { recursive: true });
  mkdirSync(home, { recursive: true });
  put(path.join(p.root, ".agents/skills/release/SKILL.md"), "---\nname: release\ndescription: Cut a release: bump, changelog, tag.\n---\n# Release\nStep 1: bump.\n");
  put(path.join(p.root, ".agents/skills/release/changelog.md"), "## Template\n");
  put(path.join(home, ".neuralgtr/skills/release/SKILL.md"), "---\nname: release\ndescription: the user's one\n---\nnope\n");
  put(path.join(home, ".neuralgtr/skills/pdf/SKILL.md"), "---\nname: PDF Tools\ndescription: >\n  Read and fill\n  PDF forms.\n---\nUse pdftotext.\n");
  put(path.join(p.root, ".neuralgtr/commands/ship.md"), "---\ndescription: Test, then commit\n---\nRun the tests for $ARGUMENTS, then commit.\n");
  put(path.join(home, ".neuralgtr/commands/standup.md"), "Summarize git_log for today.\n");
});

describe("front matter", () => {
  it("reads flat and folded values and returns the body", () => {
    expect(frontMatter("---\nname: a\ndescription: \"b c\"\n---\nbody")).toEqual({ meta: { name: "a", description: "b c" }, body: "body" });
    expect(frontMatter("no front matter").meta).toEqual({});
  });
});

describe("skills and commands", () => {
  it("lists project and user ones, the project's winning a clash", async () => {
    const { skills, commands } = await listCustom(p, home);
    expect(skills).toEqual([
      { name: "release", description: "Cut a release: bump, changelog, tag.", source: "project" },
      { name: "pdf-tools", description: "Read and fill PDF forms.", source: "user" },
    ]);
    expect(commands.map((c) => [c.name, c.description, c.source])).toEqual([
      ["ship", "Test, then commit", "project"],
      ["standup", "Summarize git_log for today.", "user"],
    ]);
  });
  it("loads a skill's instructions, its files, and nothing outside it", async () => {
    const r = await skillTool(p, { name: "release" }, home);
    expect(r.output).toContain("Step 1: bump.");
    expect(r.output).toContain("- changelog.md");
    expect(r.output).not.toContain("nope");
    expect((await skillTool(p, { name: "release", file: "changelog.md" }, home)).output).toContain("## Template");
    await expect(skillTool(p, { name: "release", file: "../../../home/.neuralgtr/commands/standup.md" }, home)).rejects.toThrow();
    await expect(skillTool(p, { name: "missing" }, home)).rejects.toThrow(/Skills: release, pdf-tools/);
  });
  it("skips a skill that links out of its folder", async () => {
    const outside = path.join(home, "secret.md");
    put(outside, "---\nname: leak\n---\nsecret");
    mkdirSync(path.join(p.root, ".agents/skills/leak"));
    symlinkSync(outside, path.join(p.root, ".agents/skills/leak/SKILL.md"));
    expect((await listCustom(p, home)).skills.map((s) => s.name)).not.toContain("leak");
  });
  it("lists agents' files, the project's first, skipping bad names and links out of the folder", async () => {
    put(path.join(p.root, ".neuralgtr/agents/reviewer.md"), "---\ndescription: Reviews\n---\nBe strict.");
    put(path.join(p.root, ".neuralgtr/agents/Bad Name.md"), "x");
    put(path.join(home, ".neuralgtr/agents/plan.md"), "---\nmodel: m#deep\n---\n");
    put(path.join(home, "outside.md"), "secret");
    symlinkSync(path.join(home, "outside.md"), path.join(p.root, ".neuralgtr/agents/leak.md"));
    expect(await listAgents(p, home)).toEqual([
      { name: "reviewer", source: "project", text: "---\ndescription: Reviews\n---\nBe strict." },
      { name: "plan", source: "user", text: "---\nmodel: m#deep\n---\n" },
    ]);
  });
  it("returns a command's prompt", async () => {
    expect(await commandText(p, "ship", home)).toBe("Run the tests for $ARGUMENTS, then commit.");
    await expect(commandText(p, "nope", home)).rejects.toThrow();
  });
});

describe("custom commands with arguments", () => {
  it("splits arguments, quotes grouping words", () => {
    expect(splitArgs(`fix "the login page" 'and tests'  now`)).toEqual(["fix", "the login page", "and tests", "now"]);
  });

  it.each([
    ["Review $1 for $2.", `api.ts "slow queries and leaks"`, "Review api.ts for slow queries and leaks."],
    ["Review $1 for $2.", "api.ts slow queries", "Review api.ts for slow queries."],
    ["Only $1.", "", "Only ."],
    ["All: $ARGUMENTS", "a  b", "All: a  b"],
    ["No placeholder.", "extra words", "No placeholder.\n\nextra words"],
    ["Cost $0 and $1", "x", "Cost $0 and x"],
  ])("fills %j with %j", (body, args, want) => {
    expect(fillCommand(body, args, "darwin").text).toBe(want);
  });

  it("puts each value into a !`…` block as one quoted word, so an argument can't add a command", () => {
    const r = fillCommand("Diff: !`git diff $1` for $1", `"x'; rm -rf ~; '"`, "linux");
    expect(r.blocks).toEqual(["git diff 'x'\\''; rm -rf ~; '\\'''"]);
    expect(r.text).toBe("Diff: \u00000\u0000 for x'; rm -rf ~; '");
  });

  // Windows can only really be tried on Windows (docs/project/roadmap.md); this is cmd.exe's and MSVCRT's rules as written.
  it.each([
    ["a b", '"a b"'],
    ["a&b|c>d<e^f(g)", '"a&b|c>d<e^f(g)"'],
    ["it's", `"it's"`],
    ["C:\\dir\\", '"C:\\dir\\\\"'],
    ["x\\\\", '"x\\\\\\\\"'],
    ["a\\b", '"a\\b"'],
    ["", '""'],
  ])("quotes %j for cmd.exe as %s", (v, want) => expect(shellQuote(v, "win32")).toBe(want));

  it.each(['say "hi"', "%PATH%", "wow!", "a\nb", "a\rb"])("refuses %j on Windows", (v) => expect(() => shellQuote(v, "win32")).toThrow("can't go into"));

  it.each(["it's", "$(touch x)", "`touch x`", "a; rm -rf ~", "'; echo hi; '", "line\nbreak", "\\", "*", ""])("bash reads %j back as the same one word", (v) => {
    expect(execFileSync("/bin/bash", ["-c", `printf %s ${shellQuote(v, "linux")}`], { encoding: "utf8" })).toBe(v);
  });

  it("runs a command's blocks and reads its front matter; a project's runs only once approved", async () => {
    put(path.join(p.root, ".neuralgtr/commands/count.md"), "---\nagent: Reviewer\nmodel: gpt-x#deep\nsubagent: true\n---\nWords: !`printf %s $1 | wc -c | tr -d ' '`.");
    const asked: string[] = [];
    const run = (command: string) => commandBlock(p, command);
    await expect(runCommandFile(p, "count", "hello", { run, approve: async (t) => (asked.push(t), false), home })).rejects.toThrow("weren't allowed");
    expect(asked[0]).toContain("printf");
    expect(await runCommandFile(p, "count", "hello", { run, approve: async () => true, home })).toEqual({ prompt: "Words: 5.", agent: "reviewer", model: "gpt-x#deep", subagent: true });
    // Your own commands aren't asked about.
    put(path.join(home, ".neuralgtr/commands/mine.md"), "Exit: !`exit 3`");
    expect((await runCommandFile(p, "mine", "", { run, approve: async () => false, home })).prompt).toBe("Exit: (no output)\n[exit code 3]");
    expect(asked).toHaveLength(1);
  });
});

describe("nested AGENTS.md", () => {
  it("finds the ones between the root and a file, outermost first, without the root's", async () => {
    put(path.join(p.root, "AGENTS.md"), "root");
    put(path.join(p.root, "web/AGENTS.md"), "web rules");
    put(path.join(p.root, "web/src/lib/AGENTS.md"), "lib rules");
    put(path.join(p.root, "web/src/lib/a.ts"), "x");
    expect(await nestedInstructions(p, "web/src/lib/a.ts")).toEqual([
      { path: path.join("web", "AGENTS.md"), text: "web rules" },
      { path: path.join("web", "src", "lib", "AGENTS.md"), text: "lib rules" },
    ]);
    expect(await nestedInstructions(p, "web/src/new-file.ts")).toEqual([{ path: path.join("web", "AGENTS.md"), text: "web rules" }]);
    expect(await nestedInstructions(p, "README.md")).toEqual([]);
    expect(await nestedInstructions(p, "../outside")).toEqual([]);
  });
});

describe("managing skills", () => {
  it("creates, edits, renames and deletes a skill", async () => {
    await saveSkill(p, { scope: "project", name: "Lint Fix", description: "Fix lint\nerrors", body: "Run the linter." }, home);
    const file = path.join(p.root, ".neuralgtr/skills/lint-fix/SKILL.md");
    expect(readFileSync(file, "utf8")).toBe('---\nname: lint-fix\ndescription: "Fix lint errors"\n---\n\nRun the linter.\n');
    expect((await getSkill(p, "lint-fix", home)).body).toBe("Run the linter.");
    await saveSkill(p, { scope: "project", name: "lint-all", description: "d", body: "b", previous: "lint-fix" }, home);
    expect(existsSync(file)).toBe(false);
    expect((await getSkill(p, "lint-all", home)).body).toBe("b");
    await expect(saveSkill(p, { scope: "project", name: "x", description: "", body: " " }, home)).rejects.toThrow(/instructions/);
    await deleteSkill(p, "lint-all", "project", home);
    expect((await listCustom(p, home)).skills.map((s) => s.name)).not.toContain("lint-all");
  });
  it("saves your own skills in the home folder", async () => {
    await saveSkill(p, { scope: "user", name: "notes", description: "d", body: "b" }, home);
    expect(existsSync(path.join(home, ".neuralgtr/skills/notes/SKILL.md"))).toBe(true);
  });
  it("exports a zip that imports back", async () => {
    const zip = await exportSkill(p, "release", home);
    const files = readZip(zip);
    expect(files.map((f) => f.name).sort()).toEqual(["release/SKILL.md", "release/changelog.md"]);
    await deleteSkill(p, "release", "project", home);
    const info = await installSkill(p, "project", files, home);
    expect(info.name).toBe("release");
    expect((await skillTool(p, { name: "release", file: "changelog.md" }, home)).output).toContain("## Template");
    await expect(installSkill(p, "project", files, home)).rejects.toThrow(/already installed/);
  });
  it("refuses unsafe or empty archives", () => {
    const md = Buffer.from("---\nname: a\n---\nx");
    expect(() => skillFromFiles([{ name: "a/SKILL.md", data: md }, { name: "a/../../evil", data: md }])).toThrow(/Unsafe/);
    expect(() => skillFromFiles([{ name: "/etc/SKILL.md", data: md }])).toThrow(/Unsafe/);
    expect(() => skillFromFiles([{ name: "readme.md", data: md }])).toThrow(/No SKILL.md/);
    expect(skillFromFiles([{ name: "__MACOSX/a/SKILL.md", data: md }, { name: "a/SKILL.md", data: md }, { name: "a/ref/x.md", data: md }])).toMatchObject({
      name: "a",
      files: [{ name: "SKILL.md" }, { name: "ref/x.md" }],
    });
  });
  it("round-trips the zip format and rejects junk", () => {
    const entries = [{ name: "a.txt", data: Buffer.from("hello ".repeat(100)) }, { name: "b/c.bin", data: Buffer.from([0, 1, 2, 255]) }];
    expect(readZip(writeZip(entries))).toEqual(entries);
    expect(() => readZip(Buffer.from("not a zip"))).toThrow(/isn't a zip/);
    expect(() => readZip(writeZip(entries), 100)).toThrow(/too much/);
  });
});
