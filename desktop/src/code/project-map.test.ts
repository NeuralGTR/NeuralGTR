import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { projectMap } from "./project-map";

/** A git repository with these files, committed, so only later writes count as uncommitted changes. */
function repo(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "ngtr-map-"));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  git("init", "-q");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "init");
  return root;
}

const BASE = {
  "src/store.ts": "export class SessionStore {\n  load(id: string) {\n    return id;\n  }\n}\nexport function openSessionStore() {\n  return new SessionStore();\n}\n",
  "src/routes.ts": "import { openSessionStore } from './store';\nexport function handleRequest() {\n  const when = () => 1;\n  return openSessionStore();\n}\n",
  "src/jobs.ts": "import { openSessionStore, SessionStore } from './store';\nexport function runNightlyJobs(s: SessionStore) {\n  return openSessionStore();\n}\n",
  "src/lonely.ts": "export function neverUsedHelper() {}\n",
  "src/store.test.ts": "import { openSessionStore } from './store';\nfunction makeFixtureStore() { return openSessionStore(); }\n",
  "README.md": "# Title\n",
};

describe("projectMap", () => {
  it("lists the most-used file first, with declaration lines, and leaves out tests, local helpers and prose", async () => {
    const map = (await projectMap({ root: repo(BASE), network: true }))!;
    const files = [...map.matchAll(/^(\S+):$/gm)].map((m) => m[1]);
    expect(files[0]).toBe("src/store.ts");
    expect(map).toContain("src/store.ts:\n  1: export class SessionStore {\n  2: load(id: string) {\n  6: export function openSessionStore() {");
    expect(files).toEqual(expect.arrayContaining(["src/routes.ts", "src/jobs.ts", "src/lonely.ts"]));
    expect(map).not.toContain("store.test.ts");
    expect(map).not.toContain("makeFixtureStore");
    expect(map).not.toContain("when");
    expect(map).not.toContain("README.md");
  });

  it("tilts toward files with uncommitted changes", async () => {
    const root = repo({ ...BASE, "src/a.ts": "export function alphaWidget() {}\n", "src/b.ts": "export function betaWidget() {}\n" });
    const order = async () => [...(await projectMap({ root, network: true }))!.matchAll(/^(src\/[ab]\.ts):$/gm)].map((m) => m[1]);
    expect(await order()).toEqual(["src/a.ts", "src/b.ts"]);
    writeFileSync(path.join(root, "src/b.ts"), "export function betaWidget() {\n  return 2;\n}\n");
    expect(await order()).toEqual(["src/b.ts", "src/a.ts"]);
  });

  it("reads nothing through a link that leads out of the project", async () => {
    const outside = mkdtempSync(path.join(os.tmpdir(), "ngtr-out-"));
    writeFileSync(path.join(outside, "secret.ts"), "export function privateKeyLoader() {}\n");
    const root = repo(BASE);
    symlinkSync(path.join(outside, "secret.ts"), path.join(root, "src", "linked.ts"));
    symlinkSync(outside, path.join(root, "elsewhere"));
    expect(await projectMap({ root, network: true })).not.toContain("privateKeyLoader");
  });

  it("stays within its size and answers null for a project without code", async () => {
    const many = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`src/m${i}.ts`, `export function moduleNumber${i}Handler() {}\nexport function moduleNumber${i}Builder() {}\n`]));
    expect((await projectMap({ root: repo(many), network: true }))!.length).toBeLessThanOrEqual(6000);
    expect(await projectMap({ root: repo({ "notes.md": "# Notes\n" }), network: true })).toBeNull();
  });
});
