import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { localCalls, localProject } from "../src/code/local-calls.js";
import { pluginsCommand } from "./plugins-command.js";

let home: string;
let root: string;
let state: string;
let said: string;
let answer: boolean;
let questions: string[];
const run = (...args: string[]) => pluginsCommand(state, root, args, async (q) => (questions.push(q), answer), home);

/** A plugin as an earlier `ngtr plugins add` left it. */
const installed = () => {
  const dir = path.join(home, ".neuralgtr", "plugins", "night");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "plugin.json"), JSON.stringify({ name: "Night", version: "1.0.0", slots: [{ slot: "command", name: "standup", description: "d", prompt: "Summarize $ARGUMENTS." }] }));
  writeFileSync(path.join(dir, ".source.json"), JSON.stringify({ kind: "npm", name: "night", version: "1.0.0", integrity: "sha512-abc" }));
};

beforeEach(() => {
  [home, root, state] = ["home", "root", "state"].map((n) => mkdtempSync(path.join(os.tmpdir(), `ngtr-plugins-${n}-`)));
  said = "";
  answer = true;
  questions = [];
  for (const s of [process.stdout, process.stderr]) vi.spyOn(s, "write").mockImplementation((t) => ((said += String(t)), true));
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const d of [home, root, state]) rmSync(d, { recursive: true, force: true });
});

it("lists a plugin with what it adds and its exact source", async () => {
  installed();
  expect(await run()).toBe(0);
  expect(said).toMatch(/off +Night 1\.0\.0[\s\S]*\/night:standup[\s\S]*npm: night@1\.0\.0\nsha512-abc/);
});

it("removes one only after a yes, and never one that wasn't installed", async () => {
  installed();
  answer = false;
  expect(await run("remove", "Night")).toBe(1);
  expect(questions).toHaveLength(1);
  expect(await run("remove", "nope")).toBe(1);
  answer = true;
  expect(await run("remove", "night")).toBe(0);
  expect(readdirSync(path.join(home, ".neuralgtr", "plugins"))).toEqual([]);
});

it("explains a source it can't install from and an unknown subcommand", async () => {
  expect(await run("add", "http://git.example.com/a.git")).toBe(1);
  expect(await run("add")).toBe(1);
  expect(await run("install", "x")).toBe(1);
  expect(questions).toEqual([]);
  expect(said).toContain("owner/repo");
});

it("runs a plugin's command in the terminal only once the plugin is on", async () => {
  installed();
  const p = localProject(root);
  let yes = false;
  const call = localCalls(p, state, { home, askPlugin: () => async () => yes });
  const send = () => call("code:command-run", { project: p.id, name: "night:standup", args: "Monday" });
  await expect(send()).rejects.toThrow("No command");
  yes = true;
  await call("code:plugins", { project: p.id, ask: true });
  expect(await send()).toEqual({ prompt: "Summarize Monday." });
});
