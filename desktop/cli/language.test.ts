import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { currentLanguage, ngtrLocale, parseLanguage, takeLanguage, useLanguage } from "./language.js";
import { actions, builtInThemes, loadPrefs, savePrefs } from "./prefs.js";
import { helpLines, modeLabel, plainText } from "./tui.js";

beforeEach(() => {
  for (const k of ["LC_ALL", "LC_MESSAGES", "LANG"]) vi.stubEnv(k, "");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await useLanguage("auto", null);
});

describe("which language ngtr speaks", () => {
  it("follows the terminal, then the saved choice, then --language", async () => {
    vi.stubEnv("LC_ALL", "fr_FR.UTF-8");
    await useLanguage("auto", null);
    expect(ngtrLocale()).toBe("fr");
    await useLanguage("de");
    expect(ngtrLocale()).toBe("de");
    await useLanguage("de", "ja");
    expect(ngtrLocale()).toBe("ja");
    // `ngtr reload` reads the saved choice again; --language still holds for this run.
    await useLanguage("es");
    expect(ngtrLocale()).toBe("ja");
    // --language auto follows the terminal, whatever is saved.
    await useLanguage("de", "auto");
    expect([ngtrLocale(), currentLanguage()]).toEqual(["fr", "auto"]);
  });

  it("changes words that were on screen before the pick: modes, help, keys and themes", async () => {
    const words = () => [modeLabel("full-auto"), ...helpLines().map(plainText), ...Object.values(actions()), ...builtInThemes().map((t) => t.description)];
    const english = words();
    await useLanguage("de");
    const german = words();
    expect(german).toHaveLength(english.length);
    expect(german.filter((w, i) => w !== english[i]).length).toBeGreaterThan(english.length * 0.8);
    await useLanguage("en");
    expect(words()).toEqual(english);
  });

  it.each([
    ["de", "de"],
    ["PT_br", "pt-BR"],
    ["zh", "zh-Hans"],
    ["en-GB", "en"],
    [" Auto ", "auto"],
    ["klingon", null],
    ["", null],
    [undefined, null],
    [7, null],
  ])("reads %j as %j", (raw, want) => expect(parseLanguage(raw)).toBe(want));
});

describe("--language on the command line", () => {
  it.each([
    [["--language", "de", "fix it"], ["fix it"], "de"],
    [["models", "serve", "--language=ja", "--port", "1"], ["models", "serve", "--port", "1"], "ja"],
    [["--help", "--language"], ["--help"], undefined],
  ])("takes it out of %j", (argv, rest, value) => expect(takeLanguage(argv)).toEqual({ argv: rest, given: true, value }));

  it.each([[["fix it"]], [["launch", "aider", "--", "--language", "de"]], [["mcp", "add", "x", "npx", "server", "--language", "de"]]])("leaves %j alone", (argv) =>
    expect(takeLanguage(argv)).toEqual({ argv, given: false }),
  );
});

describe("the language in ngtr.json", () => {
  let home: string;
  const file = () => path.join(home, ".neuralgtr", "ngtr.json");
  beforeEach(() => {
    home = mkdtempSync(path.join(os.tmpdir(), "ngtr-language-"));
    vi.spyOn(os, "homedir").mockReturnValue(home);
    mkdirSync(path.join(home, ".neuralgtr"));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(home, { recursive: true, force: true });
  });

  it("is saved beside the other settings and read back", () => {
    writeFileSync(file(), '{"theme":"dark"}');
    expect(loadPrefs().language).toBe("auto");
    expect(savePrefs({ language: "pt-BR" })).toBe(true);
    expect(JSON.parse(readFileSync(file(), "utf8"))).toEqual({ theme: "dark", language: "pt-BR" });
    expect(loadPrefs()).toMatchObject({ language: "pt-BR", errors: [] });
  });

  it("says so when it isn't one ngtr has, and follows the terminal", () => {
    writeFileSync(file(), '{"language":"klingon"}');
    expect(loadPrefs()).toMatchObject({ language: "auto", errors: [expect.stringContaining("zh-Hans")] });
  });
});
