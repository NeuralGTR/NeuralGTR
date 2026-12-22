import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fileTree, parseUnifiedDiff, untrackedFile } from "./diffview.js";
import { bindingFor, loadPrefs, loadThemes, parseKey, parseKeymap, parseTheme, savePrefs } from "./prefs.js";
import { diffViewLines, plainText, tabBar, themeColors } from "./tui.js";
import { WHATS_NEW, whatsNew } from "./whats-new.js";

describe("ngtr key bindings (ngtr.json `leader` and `keys`)", () => {
  it.each([
    ["ctrl+x", { name: "x", ctrl: true, meta: false, shift: false }],
    ["Alt+N", { name: "n", ctrl: false, meta: true, shift: false }],
    ["shift+tab", { name: "tab", ctrl: false, meta: false, shift: true }],
    ["f5", { name: "f5", ctrl: false, meta: false, shift: false }],
    ["enter", { name: "return", ctrl: false, meta: false, shift: false }],
    ["hyper+x", null],
    ["ctrl+banana", null],
  ])("reads %s", (raw, want) => expect(parseKey(raw)).toEqual(want));

  it("keeps the defaults, adds yours, removes with null and explains what it left out", () => {
    const { keymap, errors } = parseKeymap("ctrl+o", { "leader g": "/goal", f5: "/diff", "leader d": null, "ctrl+c": "/exit", q: "/exit", "leader z": "fly", "ctrl+banana": "/x" });
    expect(keymap.leader).toMatchObject({ name: "o", ctrl: true });
    const after = (name: string) => bindingFor(keymap, true, { name }, name)?.target;
    expect(after("g")).toEqual({ line: "/goal" });
    expect(after("n")).toEqual({ action: "tab-new" });
    expect(after("d")).toBeUndefined();
    expect(bindingFor(keymap, false, { name: "f5" })?.target).toEqual({ line: "/diff" });
    // A leader binding never fires without the leader, and a plain one never after it.
    expect(bindingFor(keymap, false, { name: "g" }, "g")).toBeNull();
    expect(bindingFor(keymap, true, { name: "f5" })).toBeNull();
    expect(errors.join("\n")).toMatch(/"ctrl\+c": Ctrl\+C, Enter and Esc keep/);
    expect(errors.join("\n")).toMatch(/"q": a key you type in messages/);
    expect(errors.join("\n")).toMatch(/"leader z": "fly" is neither/);
    expect(errors.join("\n")).toMatch(/"ctrl\+banana": not a key/);
    expect(keymap.bindings.some((b) => !b.leader && b.key.name === "q")).toBe(false);
  });

  it("refuses a reserved or broken leader and keeps Ctrl+X", () => {
    for (const bad of ["escape", "ctrl+c", 7]) {
      const { keymap, errors } = parseKeymap(bad, undefined);
      expect(keymap.leader).toMatchObject({ name: "x", ctrl: true });
      expect(errors).toHaveLength(1);
    }
  });
});

describe("ngtr themes", () => {
  it("checks a theme file and keeps the good colours", () => {
    expect(parseTheme("x", { base: "blue" })).toMatchObject({ theme: null });
    const r = parseTheme("mine", { base: "light", colors: { accent: "#123456", nope: "#000000", muted: "red" } });
    expect(r.theme).toMatchObject({ base: "light", colors: { accent: "#123456" } });
    expect(r.error).toMatch(/left out nope, muted/);
  });

  it("draws with the named theme; NGTR_THEME wins; auto follows the terminal", () => {
    const themes = [{ name: "mine", base: "light" as const, colors: { accent: "#123456" } }, { name: "dark", base: "dark" as const, colors: {} }];
    expect(themeColors("truecolor", {}, "mine", themes, null)).toEqual({ depth: "truecolor", theme: "light", palette: { accent: "#123456" } });
    expect(themeColors("truecolor", { NGTR_THEME: "dark" }, "mine", themes, null)).toEqual({ depth: "truecolor", theme: "dark" });
    expect(themeColors("256", {}, "auto", themes, "\x1b]11;rgb:ffff/ffff/ffff\x07").theme).toBe("light");
    expect(themeColors("256", {}, "gone", themes, null).theme).toBe("dark");
  });
});

describe("ngtr.json on disk", () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(path.join(os.tmpdir(), "ngtr-prefs-"));
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });

  it("saves a field and keeps what you wrote", () => {
    mkdirSync(path.join(home, ".neuralgtr"));
    writeFileSync(path.join(home, ".neuralgtr", "ngtr.json"), JSON.stringify({ keys: { "leader g": "/goal" }, other: 1 }));
    expect(savePrefs({ theme: "light-contrast" })).toBe(true);
    expect(JSON.parse(readFileSync(path.join(home, ".neuralgtr", "ngtr.json"), "utf8"))).toEqual({ keys: { "leader g": "/goal" }, other: 1, theme: "light-contrast" });
    const p = loadPrefs();
    expect(p.theme).toBe("light-contrast");
    expect(bindingFor(p.keymap, true, { name: "g" }, "g")?.target).toEqual({ line: "/goal" });
  });

  it("leaves a broken file alone and says so", () => {
    mkdirSync(path.join(home, ".neuralgtr"));
    writeFileSync(path.join(home, ".neuralgtr", "ngtr.json"), "{ nope");
    expect(loadPrefs()).toMatchObject({ theme: "auto", seenVersion: null, errors: [expect.stringMatching(/not valid JSON/)] });
    expect(savePrefs({ theme: "dark" })).toBe(false);
    expect(readFileSync(path.join(home, ".neuralgtr", "ngtr.json"), "utf8")).toBe("{ nope");
  });

  it("adds your themes; yours win on a name", () => {
    mkdirSync(path.join(home, ".neuralgtr", "themes"), { recursive: true });
    writeFileSync(path.join(home, ".neuralgtr", "themes", "dark.json"), JSON.stringify({ base: "dark", colors: { accent: "#ff8800" } }));
    writeFileSync(path.join(home, ".neuralgtr", "themes", "bad.json"), "{");
    const { themes, errors } = loadThemes();
    expect(themes.filter((t) => t.name === "dark")).toEqual([expect.objectContaining({ colors: { accent: "#ff8800" } })]);
    expect(errors).toEqual(["Theme bad: not valid JSON."]);
  });
});

const DIFF = `diff --git a/src/a.ts b/src/a.ts
index 1..2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,3 @@
 keep
-old
+new
 tail
@@ -10,2 +10,3 @@
 ten
+eleven
 twelve
diff --git a/img.png b/img.png
new file mode 100644
Binary files /dev/null and b/img.png differ
diff --git a/old/name.ts b/src/name.ts
similarity index 90%
rename from old/name.ts
rename to src/name.ts
`;

describe("the /diff viewer", () => {
  it("reads git's diff into files and rows", () => {
    const files = parseUnifiedDiff(DIFF);
    expect(files.map((f) => [f.path, f.status, f.added, f.removed, f.binary])).toEqual([
      ["src/a.ts", "M", 2, 1, false],
      ["img.png", "A", 0, 0, true],
      ["src/name.ts", "R", 0, 0, false],
    ]);
    expect(files[0].rows).toEqual([{ kind: " ", text: "keep", n: 1 }, { kind: "-", text: "old", n: 2 }, { kind: "+", text: "new", n: 2 }, { kind: " ", text: "tail", n: 3 }, null, { kind: " ", text: "ten", n: 10 }, { kind: "+", text: "eleven", n: 11 }, { kind: " ", text: "twelve", n: 12 }]);
    expect(untrackedFile("n.txt", "a\nb\n")).toMatchObject({ status: "?", added: 2, rows: [{ kind: "+", text: "a", n: 1 }, { kind: "+", text: "b", n: 2 }] });
  });

  it("shows the name of a file git writes in quotes", () => {
    expect(parseUnifiedDiff(String.raw`diff --git "a/caf\303\251.txt" "b/caf\303\251.txt"` + "\nnew file mode 100644\nindex 0..1\n").map((f) => [f.path, f.status])).toEqual([["café.txt", "A"]]);
  });

  it("lists the files as a tree, each folder once", () => {
    expect(fileTree(["src/b.ts", "README.md", "src/lib/a.ts", "src/a.ts"]).map((r) => `${"  ".repeat(r.depth)}${r.label}${r.file === null ? "" : `#${r.file}`}`)).toEqual(["README.md#1", "src/", "  a.ts#3", "  b.ts#0", "  lib/", "    a.ts#2"]);
  });

  it("shows the tree beside the diff when wide, one at a time when narrow", () => {
    const v = { files: parseUnifiedDiff(DIFF), selected: 0, scroll: 0, focus: "files" as const };
    const wide = diffViewLines(v, 100, 20).map(plainText);
    expect(wide).toHaveLength(20);
    expect(wide[0]).toMatch(/Changes · 3 files \+2 −1/);
    expect(wide[1]).toMatch(/A img\.png bin +│ src\/a\.ts {2}\+2 −1/);
    expect(wide[3]).toMatch(/^ {4}M a\.ts \+2 −1 +│/);
    expect(wide.some((l) => /│\s+2 - old/.test(l))).toBe(true);
    for (const l of wide) expect(l.length).toBeLessThanOrEqual(100);
    const narrowFiles = diffViewLines(v, 50, 12).map(plainText);
    expect(narrowFiles.some((l) => l.includes("│"))).toBe(false);
    expect(narrowFiles.at(-1)).toMatch(/enter opens it/);
    const narrowDiff = diffViewLines({ ...v, focus: "diff" }, 50, 12).map(plainText);
    expect(narrowDiff.some((l) => l.includes("+ new"))).toBe(true);
    expect(narrowDiff.at(-1)).toMatch(/esc back to the files/);
    expect(diffViewLines({ ...v, files: [] }, 80, 10).map(plainText)[2]).toMatch(/No changes/);
  });

  it("puts each session in the tab bar: number, title, working and waiting marks", () => {
    const bar = plainText(tabBar([{ title: "Fix the login", current: true, running: false, waiting: false }, { title: "A very long session title that goes on", current: false, running: true, waiting: false }, { title: "Tests", current: false, running: true, waiting: true }], 80));
    expect(bar).toMatch(/1 Fix the login/);
    expect(bar).toMatch(/2 ● A very long.*…/);
    expect(bar).toMatch(/3 △ Tests/);
    expect(bar.length).toBeLessThanOrEqual(80);
  });
});

describe("what's new", () => {
  it("shows once per version, and not on the very first start", () => {
    const v = Object.keys(WHATS_NEW)[0];
    expect(whatsNew(v, null, false)).toBeNull();
    expect(whatsNew(v, null, true)).toEqual(WHATS_NEW[v]());
    expect(whatsNew(v, "0.0.9", false)).toEqual(WHATS_NEW[v]());
    expect(whatsNew(v, v, true)).toBeNull();
    expect(whatsNew("9.9.9", "0.0.1", true)).toBeNull();
    expect(whatsNew(`v${v}`, "0.0.9", false)).toEqual(WHATS_NEW[v]());
    expect(whatsNew(`v${v}`, v, false)).toBeNull();
  });
});
