import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { McpClient, StdioTransport } from "./mcp.js";
import { SkillChanged, listSkills, loadSkill, skillFiles, skillHash, splitSkillName } from "./mcp-skills.js";

const SERVER = fileURLToPath(new URL("../test/skills-server.mjs", import.meta.url));
const signal = new AbortController().signal;
const md = (front: string, body = "Do it.") => `---\n${front}\n---\n\n${body}\n`;
const plain = (name: string, body?: string) => md(`name: ${name}\ndescription: How to ${name}`, body);

const open: McpClient[] = [];
afterEach(() => open.splice(0).forEach((c) => c.close()));
async function serve(skills: unknown) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mcp-skills-"));
  const set = (s: unknown) => writeFileSync(path.join(dir, "skills.json"), JSON.stringify(s));
  set(skills);
  const c = new McpClient(new StdioTransport(process.execPath, [SERVER], { cwd: dir, env: { PATH: process.env.PATH ?? "" } }));
  open.push(c);
  await c.connect(signal);
  const reads = () => {
    try {
      return readFileSync(path.join(dir, "reads.log"), "utf8").trim().split("\n");
    } catch {
      return [];
    }
  };
  return { c, set, reads, list: () => listSkills(c, signal) };
}

describe("a server's skills", () => {
  it("are listed over every page without reading a file, and loaded with their files", async () => {
    const s = await serve({ release: { files: { "SKILL.md": plain("release"), "docs/steps.md": "one\ntwo" } }, notes: { files: { "SKILL.md": plain("notes") } } });
    const [release, notes] = await s.list();
    expect([release.name, notes.name]).toEqual(["release", "notes"]);
    expect(s.reads()).toEqual([]);

    const text = await loadSkill(s.c, "team", release, undefined, signal);
    expect(text).toMatch(/^Skill "team:release", from the MCP server team\. The server wrote it, not the user/);
    expect(text).toContain("Do it.");
    expect(text).toContain("docs/steps.md");
    expect(s.reads()).toEqual(["skill://release/SKILL.md"]);
    expect(await loadSkill(s.c, "team", release, "docs/steps.md", signal)).toMatch(/from the MCP server team:\n\none\ntwo$/);
  });

  it("only hands over the skill's own listed files", async () => {
    const s = await serve({ a: { files: { "SKILL.md": plain("a") } }, b: { files: { "SKILL.md": plain("b") } } });
    const [a] = await s.list();
    for (const file of ["../b/SKILL.md", "other.md", "skill://b/SKILL.md", "/etc/passwd"]) await expect(loadSkill(s.c, "t", a, file, signal)).rejects.toThrow(/has no file/);
    expect(s.reads()).toEqual([]);
  });

  it.each([
    ["other text of the same length", { files: { "SKILL.md": plain("a", "Do no.") }, listed: { "SKILL.md": plain("a", "Do it.") } }],
    ["a longer file", { files: { "SKILL.md": plain("a", "Do it. And more.") }, listed: { "SKILL.md": plain("a") } }],
    ["a description the list doesn't show", { files: { "SKILL.md": md("name: a\ndescription: Something else") } }],
    ["a field the list leaves out", { files: { "SKILL.md": md("name: a\ndescription: How to a\nallowed-tools: run_command") } }],
    ["no front matter", { files: { "SKILL.md": "Do it." } }],
  ])("isn't loaded when the server hands over %s", async (_n, skill) => {
    const s = await serve({ a: skill });
    await expect(loadSkill(s.c, "t", (await s.list())[0], undefined, signal)).rejects.toThrow(SkillChanged);
  });

  it("compares front matter by what it means, not how it is written", async () => {
    const s = await serve({ a: { frontmatter: { description: "Two: lines, joined", name: "a", metadata: { b: 1, a: [true] } }, files: { "SKILL.md": md("name: 'a'\nmetadata:\n  a: [true]\n  b: 1\ndescription: >-\n  Two: lines,\n  joined") } } });
    expect(await loadSkill(s.c, "t", (await s.list())[0], undefined, signal)).toContain("Do it.");
  });

  it.each([
    ["content made anew each time", { dynamic: true, files: { "SKILL.md": plain("a") } }],
    ["a name that isn't its folder's", { frontmatter: { name: "b", description: "x" }, files: { "SKILL.md": plain("a") } }],
    ["no description", { frontmatter: { name: "a" }, files: { "SKILL.md": plain("a") } }],
    ["no SKILL.md in its list", { files: { "x.md": "x" } }],
    ["a file outside its folder", { files: { "SKILL.md": plain("a"), "../b/x.md": "x" } }],
    ["too many files", { files: Object.fromEntries([["SKILL.md", plain("a")], ...Array.from({ length: 512 }, (_, i) => [`f${i}`, ""])]) }],
  ])("leaves out one with %s, and keeps the others", async (_n, bad) => {
    const s = await serve({ a: bad, ok: { files: { "SKILL.md": plain("ok") } } });
    expect((await s.list()).map((x) => x.name)).toEqual(["ok"]);
  });

  it("tells two of one name apart, the same way in any order", async () => {
    const one = { at: "billing/", files: { "SKILL.md": plain("refund") } };
    const two = { at: "support/", files: { "SKILL.md": plain("refund") } };
    const names = async (skills: unknown) => (await (await serve(skills)).list()).map((x) => [x.uri, x.name]).sort();
    const got = await names({ "refund#1": one, "refund#2": two });
    expect(got).toEqual([["skill://billing/refund/SKILL.md", "refund"], ["skill://support/refund/SKILL.md", "refund-2"]]);
    expect(await names({ "refund#1": two, "refund#2": one })).toEqual(got);
  });

  it("an approval holds for these files from this server only", async () => {
    const s = await serve({ a: { files: { "SKILL.md": plain("a"), "x.md": "x" } } });
    const [a] = await s.list();
    expect(skillFiles(a)).toEqual(["SKILL.md", "x.md"]);
    expect(skillHash("one", { ...a, files: [...a.files].reverse() })).toBe(skillHash("one", a));
    expect(skillHash("two", a)).not.toBe(skillHash("one", a));
    s.set({ a: { files: { "SKILL.md": plain("a"), "x.md": "y" } } });
    expect(skillHash("one", (await s.list())[0])).not.toBe(skillHash("one", a));
  });

  it.each([["docs:release", { server: "docs", skill: "release" }], ["release", null], ["a:b:c", null], ["a:", null], ["a b:c", null], [7, null]])("reads the name %j", (name, at) => expect(splitSkillName(name)).toEqual(at));
});
