import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { blocks, hookEnv, hookFile, hookMatches, hookNote, hooksHash, hooksJson, loadHooks, parseHooks, runHook } from "./hooks.js";

describe("hooks", () => {
  it("parses a hooks file and reports the first problem", () => {
    const hooks = parseHooks(JSON.stringify({ hooks: [{ event: "after_tool", tools: ["edit_file", "write_*"], command: " npx prettier --write \"$NEURALGTR_FILE\" ", timeout: 900 }] }));
    expect(hooks).toEqual([{ event: "after_tool", tools: ["edit_file", "write_*"], command: 'npx prettier --write "$NEURALGTR_FILE"', timeout: 600 }]);
    expect(parseHooks(hooksJson(hooks))).toEqual(hooks);
    expect(() => parseHooks("{")).toThrow(/valid JSON/);
    expect(() => parseHooks(JSON.stringify({ hooks: [{ event: "on_save", command: "x" }] }))).toThrow(/Hook 1: event/);
    expect(() => parseHooks(JSON.stringify({ hooks: [{ event: "turn_end", command: "" }] }))).toThrow(/command is empty/);
    expect(() => parseHooks(JSON.stringify({ hooks: [{ event: "before_tool", tools: ["rm -rf"], command: "x" }] }))).toThrow(/tool names/);
  });

  it("matches events and tool names with wildcards", () => {
    const h = { event: "before_tool" as const, tools: ["git_*", "run_command"], command: "x" };
    expect(hookMatches(h, "before_tool", "git_commit")).toBe(true);
    expect(hookMatches(h, "before_tool", "run_command")).toBe(true);
    expect(hookMatches(h, "before_tool", "edit_file")).toBe(false);
    expect(hookMatches(h, "after_tool", "git_commit")).toBe(false);
    expect(hookMatches({ event: "after_tool", command: "x" }, "after_tool", "anything")).toBe(true);
    expect(hookMatches({ event: "turn_end", tools: ["x"], command: "x" }, "turn_end")).toBe(true);
  });

  it("gives a hook what it is about", () => {
    expect(hookFile({ path: "src/a.ts" })).toBe("src/a.ts");
    expect(hookFile({ from: "a", to: "b" })).toBe("b");
    const env = hookEnv({ PATH: "/bin" }, { root: "/p" }, "after_tool", "edit_file", "src/a.ts");
    expect(env).toMatchObject({ PATH: "/bin", NEURALGTR_TOOL: "edit_file", NEURALGTR_FILE: "src/a.ts", NEURALGTR_FILE_ABS: "/p/src/a.ts", NEURALGTR_PROJECT_DIR: "/p" });
  });

  it("reads both files fresh, hashing the project's", async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "hooks-home-"));
    const root = mkdtempSync(path.join(os.tmpdir(), "hooks-proj-"));
    expect(await loadHooks(root, home)).toEqual({ user: [], project: null });
    mkdirSync(path.join(home, ".neuralgtr"));
    writeFileSync(path.join(home, ".neuralgtr", "hooks.json"), "nope");
    mkdirSync(path.join(root, ".neuralgtr"));
    const text = hooksJson([{ event: "turn_end", command: "npm test" }]);
    writeFileSync(path.join(root, ".neuralgtr", "hooks.json"), text);
    const files = await loadHooks(root, home);
    expect(files.userError).toMatch(/valid JSON/);
    expect(files.project).toEqual({ text, hooks: [{ event: "turn_end", command: "npm test" }], hash: hooksHash(text) });
  });

  it("runs a hook in the project with the payload on stdin; exit 2 blocks", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "hooks-run-"));
    const p = { root, network: false };
    const ok = await runHook(p, { event: "before_tool", command: 'read -r line; echo "$NEURALGTR_TOOL $NEURALGTR_FILE"; echo "$line" | grep -q \'"event":"before_tool"\'' }, "before_tool", {
      tool: "edit_file",
      args: { path: "a.txt" },
    });
    expect(ok.code).toBe(0);
    expect(ok.output).toBe("edit_file a.txt");
    const stop = await runHook(p, { event: "before_tool", command: "echo 'not on main' >&2; exit 2" }, "before_tool", { tool: "git_commit", args: {} });
    expect(blocks(stop)).toBe(true);
    expect(hookNote(stop)).toContain("exited 2]\nnot on main");
  });
});
