import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { keepClonesIn, listReferences, mentionedReferences, parseReferences, referenceTool, setReferenceApproval, type Reference } from "./references";

// Real files and the real git: HOME points at a temp folder, so the user's file and the clones land there.
const savedHome = process.env.HOME;
let home: string;
let project: string;
let docs: string;

beforeEach(() => {
  // Not the real path: on macOS that is under /private, which a reference may never be.
  home = mkdtempSync(path.join(os.tmpdir(), "ngtr-refs-"));
  process.env.HOME = home;
  project = path.join(home, "dev", "app");
  docs = path.join(home, "dev", "product-docs");
  mkdirSync(path.join(project, ".neuralgtr"), { recursive: true });
  mkdirSync(path.join(docs, "guide"), { recursive: true });
  mkdirSync(path.join(docs, "node_modules", "x"), { recursive: true });
  writeFileSync(path.join(docs, "README.md"), "# Product docs\nSign-in uses passkeys.\n");
  writeFileSync(path.join(docs, "guide", "billing.md"), "Billing\nRefunds within 30 days.\nPasskeys are optional.\n");
  writeFileSync(path.join(docs, "node_modules", "x", "index.js"), "passkeys in a dependency\n");
  writeFileSync(path.join(home, "dev", "secret.txt"), "outside\n");
});
afterEach(() => {
  process.env.HOME = savedHome;
});

describe("references.json", () => {
  it.each([
    ["../product-docs", "folder", () => docs],
    ["~/dev/product-docs", "folder", () => docs],
    ["Effect-TS/effect", "repo", () => "https://github.com/Effect-TS/effect.git"],
    ["Effect-TS/effect.git", "repo", () => "https://github.com/Effect-TS/effect.git"],
    ["https://git.corp.example/team/lib.git", "repo", () => "https://git.corp.example/team/lib.git"],
  ])("reads the source %s as a %s", (source, kind, want) => {
    const [r] = parseReferences(JSON.stringify({ lib: { source, use: "  How   it works " } }), project, "project");
    expect(r).toMatchObject({ name: "lib", kind, target: want(), use: "How it works" });
  });

  it.each([
    ["{", "valid JSON"],
    ["[]", "object"],
    [JSON.stringify({ "bad name": "a/b" }), "reference name"],
    [JSON.stringify({ x: {} }), "needs a source"],
    [JSON.stringify({ x: "~" }), "not a home"],
    [JSON.stringify({ x: "/" }), "not a home"],
    [JSON.stringify({ x: "/etc" }), "not a home"],
    [JSON.stringify({ x: "~/.ssh" }), "not a home"],
    [JSON.stringify({ x: "http://git.example/a.git" }), "https:// git URL"],
    [JSON.stringify({ x: "https://u:p@git.example/a.git" }), "https:// git URL"],
    [JSON.stringify({ x: "ssh://git@github.com/a/b" }), "https:// git URL"],
    [JSON.stringify({ x: "ext::sh -c touch% /tmp/pwned" }), "https:// git URL"],
    [JSON.stringify({ x: "a/../b" }), "https:// git URL"],
    [JSON.stringify(Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`r${i}`, "a/b"]))), "30 references"],
  ])("refuses %s", (text, why) => {
    expect(() => parseReferences(text, project, "project")).toThrow(why);
  });

  it("uses a project's file only once it is approved, and a project name wins over yours", async () => {
    mkdirSync(path.join(home, ".neuralgtr"), { recursive: true });
    writeFileSync(path.join(home, ".neuralgtr", "references.json"), JSON.stringify({ docs: "~/dev/product-docs", effect: "Effect-TS/effect" }));
    writeFileSync(path.join(project, ".neuralgtr", "references.json"), JSON.stringify({ docs: { source: "../product-docs/guide", use: "Billing rules" } }));

    const seen: string[] = [];
    setReferenceApproval(async (_id, hash) => (seen.push(hash), false));
    let got = await listReferences({ root: project, id: "p1" });
    expect(got.references.map((r) => [r.name, r.from])).toEqual([
      ["docs", "user"],
      ["effect", "user"],
    ]);
    expect(got.notes.join()).toContain("isn't approved");
    expect(seen[0]).toMatch(/^[0-9a-f]{64}$/);

    setReferenceApproval(async () => true);
    got = await listReferences({ root: project, id: "p1" });
    expect(got.references.find((r) => r.name === "docs")).toMatchObject({ from: "project", target: path.join(docs, "guide"), use: "Billing rules" });

    // Without a project id (ngtr) the project's file is never asked about, and never used.
    got = await listReferences({ root: project });
    expect(got.references.find((r) => r.name === "docs")?.from).toBe("user");
  });

  it("turns a broken file into a note instead of failing", async () => {
    writeFileSync(path.join(project, ".neuralgtr", "references.json"), "{ nope");
    const got = await listReferences({ root: project, id: "p1" });
    expect(got.references).toEqual([]);
    expect(got.notes[0]).toContain("valid JSON");
  });
});

describe("the reference tool", () => {
  const refs = (): Reference[] => parseReferences(JSON.stringify({ docs: "../product-docs" }), project, "project");

  it("lists, reads with line numbers and searches, skipping dependencies", async () => {
    expect((await referenceTool(refs(), { name: "docs" })).output).toMatch(/guide\/[\s\S]*README\.md/);
    const read = (await referenceTool(refs(), { name: "docs", path: "guide/billing.md", offset: 2, limit: 1 })).output;
    expect(read).toContain("     2\tRefunds within 30 days.");
    expect(read).not.toContain("Billing\n");
    expect(read).toContain("read on with offset 3");
    const found = (await referenceTool(refs(), { name: "docs", pattern: "passkeys" })).output.split("\n");
    expect(found.sort()).toEqual(["README.md:2: Sign-in uses passkeys.", "guide/billing.md:3: Passkeys are optional."]);
  });

  it.each([
    [{ name: "nope" }, "No reference"],
    [{ name: "docs", path: "../secret.txt" }, "outside the reference"],
    [{ name: "docs", path: "/../../secret.txt" }, "outside the reference"],
    [{ name: "docs", path: "missing.md" }, "isn't in the reference"],
    [{ name: "docs", pattern: "(" }, "regular expression"],
  ])("refuses %j", async (a, why) => {
    await expect(referenceTool(refs(), a)).rejects.toThrow(why);
  });

  it("clones a repository into the folder it was given, and says plainly when it can't", async () => {
    const [r] = parseReferences(JSON.stringify({ lib: "https://127.0.0.1:1/team/lib.git" }), project, "user");
    const clones = path.join(home, "data", "references");
    keepClonesIn(clones);
    const before = readdirSync(home);
    await expect(referenceTool([r], { name: "lib" })).rejects.toThrow("Couldn't clone https://127.0.0.1:1/team/lib.git");
    // It was tried in the folder that was given, and nowhere else.
    expect(readdirSync(home).sort()).toEqual([...before, "data"].sort());
    // One that was cloned today is read from there.
    const clone = path.join(clones, `127.0.0.1-1-team-lib-${createHash("sha256").update(r.target).digest("hex").slice(0, 8)}`);
    mkdirSync(path.join(clone, ".git"), { recursive: true });
    writeFileSync(path.join(clone, "README.md"), "The library\n");
    writeFileSync(`${clone}.fetched`, String(Date.now()));
    expect((await referenceTool([r], { name: "lib", path: "README.md" })).output).toContain("The library");
  });
});

describe("@name in a message", () => {
  it("finds named references, not e-mail addresses", () => {
    const refs = parseReferences(JSON.stringify({ docs: "../product-docs", effect: "Effect-TS/effect" }), project, "user");
    expect(mentionedReferences("check @docs and mail me@effect.dev", refs).map((r) => r.name)).toEqual(["docs"]);
    expect(mentionedReferences("@Effect: how do layers work?", refs).map((r) => r.name)).toEqual(["effect"]);
  });
});
