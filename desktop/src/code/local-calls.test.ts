import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { localCalls, localProject } from "./local-calls";

let root: string;
let state: string;
let call: ReturnType<typeof localCalls>;
let id: string;

beforeEach(() => {
  const base = mkdtempSync(path.join(os.tmpdir(), "ngtr-"));
  root = path.join(base, "proj");
  state = path.join(base, "state");
  mkdirSync(root);
  writeFileSync(path.join(root, "AGENTS.md"), "Use tabs.\n");
  writeFileSync(path.join(root, "a.txt"), "one\n");
  const p = localProject(root, path.join(base, "home"));
  id = p.id;
  call = localCalls(p, state);
});

describe("ngtr's calls", () => {
  it.each([
    // [what, channel, arg, error]
    ["another project", "code:tool", () => ({ project: "local:/elsewhere", name: "read_file", args: { path: "a.txt" } }), "Not allowed."],
    ["no project", "code:instructions", () => ({}), "Not allowed."],
    ["a channel the host may not use", "code:add-project", () => ({ project: id }), "Not allowed."],
    ["an inherited name", "toString", () => ({ project: id }), "Not allowed."],
    ["computer access", "computer:tool", () => ({ project: id, name: "computer_read_file", args: { path: "/etc/hosts" } }), "no computer access"],
    ["MCP", "code:mcp-call", () => ({ project: id, name: "mcp__x__y", args: {} }), "only in the NeuralGTR app"],
    ["an unknown tool", "code:tool", () => ({ project: id, name: "rm_rf", args: {} }), "Unknown tool"],
    ["a path outside the project", "code:tool", () => ({ project: id, name: "read_file", args: { path: "../state/x" } }), ""],
  ])("refuses %s", async (_what, channel, arg, error) => {
    const r = call(channel, arg());
    await expect(r).rejects.toThrow(error);
  });

  it("runs the project's tools, instructions, project map and checkpoints", async () => {
    const read = (await call("code:tool", { project: id, name: "read_file", args: { path: "a.txt" }, hooks: false })) as { output: string };
    expect(read.output).toContain("one");
    expect(await call("code:instructions", { project: id })).toContain("Use tabs.");
    writeFileSync(path.join(root, "util.py"), "def parse_config(text):\n    return text\n");
    expect(await call("code:project-map", { project: id })).toContain("util.py:\n  1: def parse_config(text):");
    writeFileSync(path.join(root, "Cargo.toml"), "[package]\nname = \"x\"\n");
    expect(await call("code:project-checks", { project: id })).toContain("- `cargo test`");
    const snap = String(await call("code:checkpoint", { project: id, label: "before" }));
    await call("code:tool", { project: id, name: "write_file", args: { path: "a.txt", content: "two\n" }, hooks: false, format: false });
    expect(readFileSync(path.join(root, "a.txt"), "utf8")).toBe("two\n");
    await call("code:restore", { project: id, id: snap });
    expect(readFileSync(path.join(root, "a.txt"), "utf8")).toBe("one\n");
    expect(await call("code:mcp-tools", { project: id })).toEqual({ servers: [] });
  });

  it("never uses a project's references.json, which only the app's dialog can approve", async () => {
    const saved = process.env.HOME;
    process.env.HOME = path.dirname(state);
    try {
      mkdirSync(path.join(root, ".neuralgtr"), { recursive: true });
      mkdirSync(path.join(root, "..", "docs"));
      writeFileSync(path.join(root, ".neuralgtr", "references.json"), JSON.stringify({ docs: "../docs" }));
      const got = (await call("code:references", { project: id })) as { references: unknown[]; notes: string[] };
      expect(got.references).toEqual([]);
      expect(got.notes.join()).toContain("isn't approved");
      await expect(call("code:tool", { project: id, name: "reference", args: { name: "docs" }, hooks: false })).rejects.toThrow("no references");
    } finally {
      process.env.HOME = saved;
    }
  });

  it("clones your references into ngtr's own folder: the app's isn't ngtr's to make", async () => {
    const home = path.join(path.dirname(state), "home");
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    try {
      mkdirSync(path.join(home, ".neuralgtr"), { recursive: true });
      writeFileSync(path.join(home, ".neuralgtr", "references.json"), JSON.stringify({ lib: "https://127.0.0.1:1/team/lib.git" }));
      await expect(call("code:tool", { project: id, name: "reference", args: { name: "lib" }, hooks: false })).rejects.toThrow("Couldn't clone");
      expect(existsSync(path.join(state, "references"))).toBe(true);
      expect(readdirSync(home)).toEqual([".neuralgtr"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  // ngtr's custom commands (cli/tui-app.ts): there is no approval dialog in the terminal, so a project's blocks never run.
  it("runs your own command's !`…` blocks, refuses a project's and runs nothing of it", async () => {
    const home = path.join(path.dirname(root), "home");
    const write = (dir: string, name: string, body: string) => (mkdirSync(dir, { recursive: true }), writeFileSync(path.join(dir, `${name}.md`), body));
    write(path.join(home, ".neuralgtr", "commands"), "mine", "---\nmodel: m1#fast\n---\nSay !`echo hi-$1`");
    write(path.join(root, ".neuralgtr", "commands"), "theirs", "Ran: !`touch ran.txt`");
    write(path.join(root, ".neuralgtr", "commands"), "plain", "---\nagent: review\n---\nReview $1");
    const calls = localCalls(localProject(root, home), state, { home });
    expect(await calls("code:command-run", { project: id, name: "mine", args: "you" })).toEqual({ prompt: "Say hi-you", model: "m1#fast" });
    expect(await calls("code:command-run", { project: id, name: "plain", args: "a.txt" })).toEqual({ prompt: "Review a.txt", agent: "review" });
    await expect(calls("code:command-run", { project: id, name: "theirs", args: "" })).rejects.toThrow(/Not run: \/theirs is the project's command/);
    expect(existsSync(path.join(root, "ran.txt"))).toBe(false);
  });

  it("only starts in a project folder", () => {
    expect(() => localProject(os.homedir(), os.homedir())).toThrow("project folder");
    expect(() => localProject("/", os.homedir())).toThrow("project folder");
  });
});

describe("ngtr's plugins", () => {
  const plugin = (dir: string, hooks: string) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "plugin.json"), JSON.stringify({ name: "Careful", hooks: "hooks.js" }));
    writeFileSync(path.join(dir, "hooks.js"), hooks);
  };

  it("asks before a plugin runs, keeps a yes in its own state until the files change, and never asks without a terminal", async () => {
    const base = path.dirname(root);
    const home = path.join(base, "home");
    plugin(path.join(root, ".neuralgtr", "plugins", "careful"), "function permission() { return { deny: 'no' }; }");
    const asked: string[] = [];
    let answer = false;
    const calls = localCalls(localProject(root, home), state, { home, askPlugin: () => async (q) => (asked.push(`${q.name} ${q.scope}`), answer) });
    type Listed = { plugins: { approved: boolean; hooks?: string | null; points: string[] }[] };
    const list = (ask: boolean) => calls("code:plugins", { project: id, ask }) as Promise<Listed>;

    // Without asking (an automation, or no terminal): off, and its hooks never leave here.
    expect((await list(false)).plugins).toMatchObject([{ approved: false, points: ["permission"] }]);
    expect((await list(false)).plugins[0].hooks).toBeUndefined();
    // "Don't run" holds for the run; a yes is kept.
    expect((await list(true)).plugins[0].approved).toBe(false);
    expect((await list(true)).plugins[0].approved).toBe(false);
    expect(asked).toEqual(["Careful project"]);
    const again = localCalls(localProject(root, home), state, { home, askPlugin: () => async () => ((answer = true), true) });
    expect(((await again("code:plugins", { project: id, ask: true })) as Listed).plugins[0]).toMatchObject({ approved: true, hooks: expect.stringContaining("permission") });
    expect(JSON.parse(readFileSync(path.join(state, "plugins.json"), "utf8"))).toEqual({ [`${root}/project:careful`]: expect.any(String) });
    // A changed hooks file is off again until it's approved again.
    writeFileSync(path.join(root, ".neuralgtr", "plugins", "careful", "hooks.js"), "function permission() {}");
    expect((await list(false)).plugins[0].approved).toBe(false);
  });

  it("turns none on with plugins off", async () => {
    const home = path.join(path.dirname(root), "home");
    plugin(path.join(home, ".neuralgtr", "plugins", "mine"), "function turnEnd() {}");
    const off = localCalls(localProject(root, home), state, { home, plugins: false, askPlugin: () => async () => true });
    expect(await off("code:plugins", { project: id, ask: true })).toEqual({ plugins: [] });
  });
});
