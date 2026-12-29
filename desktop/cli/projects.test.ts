import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openFolders, type Folders } from "./projects";

let dir: string;
let folders: Folders;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-folders-"));
  for (const d of ["one", "two"]) mkdirSync(path.join(dir, d));
  folders = openFolders({ stateDir: path.join(dir, "state"), sandbox: false, plugins: false, askPlugin: () => null, askMcp: () => null });
});
afterEach(() => {
  folders.close();
  rmSync(dir, { recursive: true, force: true });
});

const run = (project: string, command: string, callId = "c1") => folders.call<{ output: string }>("code:tool", { project, name: "run_command", args: { command }, callId });

describe("ngtr's folders", () => {
  it("keeps each call in the folder it names", async () => {
    const one = folders.open(path.join(dir, "one"));
    const two = folders.open(path.join(dir, "two"));
    writeFileSync(path.join(two.root, "only-two.txt"), "x");
    await expect(folders.call("code:tool", { project: one.id, name: "read_file", args: { path: "only-two.txt" } })).rejects.toThrow();
    await expect(folders.call("code:tool", { project: one.id, name: "read_file", args: { path: "../two/only-two.txt" } })).rejects.toThrow();
    expect(folders.open(one.root)).toBe(one);
  });

  it("refuses a folder nobody opened, and one that isn't there", async () => {
    await expect(run(`local:${path.join(dir, "one")}`, "echo x")).rejects.toThrow("Not allowed.");
    await expect(folders.call("code:tool", undefined)).rejects.toThrow("Not allowed.");
    expect(() => folders.open("one")).toThrow(/absolute/);
    expect(() => folders.open(path.join(dir, "three"))).toThrow(/not a folder/);
    expect(() => folders.open(os.homedir())).toThrow();
  });

  it("stops a running command by its id alone, as the host asks", async () => {
    const one = folders.open(path.join(dir, "one"));
    const done = run(one.id, "sleep 2; echo late > late.txt").catch(() => null);
    await new Promise((r) => setTimeout(r, 200));
    const from = Date.now();
    await folders.call("code:abort", { callId: "c1" });
    await done;
    expect(Date.now() - from).toBeLessThan(1500);
    expect(existsSync(path.join(one.root, "late.txt"))).toBe(false);
  });

  it("gives the host this computer's managed policy, which it asks for without a project", async () => {
    folders.open(path.join(dir, "one"));
    expect(await folders.call("code:managed-policy")).toHaveProperty("policy");
  });
});
