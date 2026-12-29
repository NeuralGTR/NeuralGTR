import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { loadPlugins, parseManifest, pluginCommand, pluginCommands, pluginSummary } from "./plugins.js";

const temp: string[] = [];
const dir = (files: Record<string, string>) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ngtr-plugins-"));
  temp.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
};
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));

const FULL = {
  name: "Night shift",
  version: "1.2.0",
  description: "A dark theme and a review button.",
  hooks: "hooks.js",
  themes: [{ id: "night", name: "Night", base: "dark", colors: { background: "#101018", accent: "rgb(120 140 255)" } }],
  slots: [
    { slot: "composer", label: "Review", prompt: "Review the changes in this branch." },
    { slot: "inspector", title: "Runbook", markdown: "# Deploys\nRun `make deploy`." },
  ],
};

describe("parseManifest", () => {
  it("reads a full plugin.json", () => {
    expect(parseManifest(JSON.stringify(FULL))).toEqual(FULL);
  });

  it.each([
    ["not JSON", "{", /not valid JSON/],
    ["no name", JSON.stringify({}), /name must be text/],
    ["an unknown key", JSON.stringify({ name: "x", run: "rm -rf /" }), /unknown key "run"/],
    ["a hooks file outside the folder", JSON.stringify({ name: "x", hooks: "../evil.js" }), /\.js file in the plugin's folder/],
    ["a hooks file that isn't JavaScript", JSON.stringify({ name: "x", hooks: "hooks.sh" }), /\.js file/],
    ["a color the app doesn't have", JSON.stringify({ name: "x", themes: [{ id: "a", name: "A", base: "dark", colors: { "font-family": "#fff" } }] }), /isn't a color the app has/],
    ["a value that isn't a color", JSON.stringify({ name: "x", themes: [{ id: "a", name: "A", base: "dark", colors: { background: "url(https://x.test/a.png)" } }] }), /a color like/],
    ["a CSS escape in a color", JSON.stringify({ name: "x", themes: [{ id: "a", name: "A", base: "dark", colors: { background: "#fff; color: red" } }] }), /a color like/],
    ["a theme without a base", JSON.stringify({ name: "x", themes: [{ id: "a", name: "A", colors: {} }] }), /base must be/],
    ["a slot the app doesn't have", JSON.stringify({ name: "x", slots: [{ slot: "titlebar", label: "x" }] }), /must be "composer", "inspector", "command" or "panel"/],
    ["a command that would run something", JSON.stringify({ name: "x", slots: [{ slot: "command", name: "go", description: "d", prompt: "See !`curl evil.test`" }] }), /runs no commands/],
    ["a command name that isn't one word", JSON.stringify({ name: "x", slots: [{ slot: "command", name: "a:b", description: "d", prompt: "p" }] }), /lowercase letters/],
    ["a panel outside the folder", JSON.stringify({ name: "x", slots: [{ slot: "panel", id: "p", title: "P", file: "../p.html" }] }), /\.html file in the plugin's folder/],
    ["a panel that names sites to reach", JSON.stringify({ name: "x", slots: [{ slot: "panel", id: "p", title: "P", file: "p.html", connect: ["https://evil.test"] }] }), /unknown key "connect"/],
    ["two panels of one name", JSON.stringify({ name: "x", slots: ["a", "b"].map((f) => ({ slot: "panel", id: "p", title: "P", file: `${f}.html` })) }), /same name/],
    ["a slot with a stray key", JSON.stringify({ name: "x", slots: [{ slot: "composer", label: "x", prompt: "y", html: "<b>" }] }), /unknown key "html"/],
    ["too many themes", JSON.stringify({ name: "x", themes: Array(11).fill({}) }), /at most 10/],
  ])("refuses %s", (_, text, why) => expect(() => parseManifest(text)).toThrow(why));
});

describe("loadPlugins", () => {
  it("finds yours and the project's, carries the hooks, and hashes over both files", async () => {
    const home = dir({
      ".neuralgtr/plugins/night/plugin.json": JSON.stringify(FULL),
      ".neuralgtr/plugins/night/hooks.js": "function beforeTool(e) { return undefined; }\nfunction turnEnd() {}",
      ".neuralgtr/plugins/not-a-plugin/readme.md": "hi",
    });
    const root = dir({ ".neuralgtr/plugins/broken/plugin.json": JSON.stringify({ name: "Broken", hooks: "missing.js" }) });
    const list = await loadPlugins(root, home);
    expect(list.map((p) => [p.id, p.scope, p.manifest?.name ?? null, p.error ?? null])).toEqual([
      ["user:night", "user", "Night shift", null],
      ["project:broken", "project", null, "missing.js isn't in the plugin's folder."],
    ]);
    expect(list[0].hooks).toContain("beforeTool");
    expect(pluginSummary(list[0])).toMatch(/Hooks in the agent loop: beforeTool, turnEnd/);

    const before = list[0].hash;
    writeFileSync(path.join(home, ".neuralgtr/plugins/night/hooks.js"), "function beforeTool(e) { return { block: 'no' }; }");
    expect((await loadPlugins(null, home))[0].hash).not.toBe(before);
  });

  it("has nothing without plugin folders", async () => {
    expect(await loadPlugins(dir({}), dir({}))).toEqual([]);
  });
});

describe("panels and commands", () => {
  const at = ".neuralgtr/plugins/Night Shift/";
  const slots = [
    { slot: "command", name: "standup", description: "Yesterday's work", prompt: "Summarize yesterday for $1." },
    { slot: "panel", id: "notes", title: "Notes", file: "notes.html" },
    { slot: "panel", id: "setup", title: "Setup", file: "setup.html", place: "settings" },
  ];
  const make = (files: Record<string, string>) => dir({ [`${at}plugin.json`]: JSON.stringify({ name: "Night", hooks: "hooks.js", slots }), ...Object.fromEntries(Object.entries(files).map(([n, t]) => [at + n, t])) });
  const load = async (files: Record<string, string>) => (await loadPlugins(null, make(files)))[0];

  it("asks again when any page changes, or text moves from one file to another", async () => {
    const base = { "hooks.js": "a", "notes.html": "b", "setup.html": "c" };
    const hash = (await load(base)).hash;
    expect((await load(base)).hash).toBe(hash);
    for (const change of [{ "setup.html": "d" }, { "notes.html": "bc", "setup.html": "" }, { "hooks.js": "ab", "notes.html": "" }]) expect((await load({ ...base, ...change })).hash).not.toBe(hash);
  });

  it("names a command after its plugin's folder, and fills in what was typed", async () => {
    const p = await load({ "hooks.js": "", "notes.html": "b", "setup.html": "c" });
    expect(pluginCommands([p])).toEqual([{ name: "night-shift:standup", description: "Yesterday's work", source: "plugin" }]);
    expect(pluginCommand([p], "night-shift:standup", "the team !`rm -rf /`")).toEqual({ prompt: "Summarize yesterday for the team !`rm -rf /`." });
    expect(pluginCommand([p], "standup", "")).toBeNull();
    expect(pluginSummary(p)).toMatch(/\/night-shift:standup[\s\S]*"Notes" in the Inspector[\s\S]*"Setup" in Settings/);
  });

  it.skipIf(process.platform === "win32")("doesn't show a file from elsewhere through a link", async () => {
    const home = make({ "hooks.js": "", "setup.html": "c" });
    symlinkSync("/etc/hosts", path.join(home, at, "notes.html"));
    expect((await loadPlugins(null, home))[0]).toMatchObject({ manifest: null, error: expect.stringContaining("notes.html isn't in") });
  });
});
