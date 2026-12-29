/** The computer's own voice, really asked where there is one. It writes a file: nothing is heard. */

import { spawnSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import { decodeWav } from "@/lib/voice/local-voice";

import { macVoices, systemVoice } from "./system-voice";

const has = process.platform !== "linux" || !spawnSync("espeak-ng", ["--version"]).error;

describe("the computer's own voice", () => {
  it.runIf(has)("says a text as a WAV file, longer for a longer one", async () => {
    const one = decodeWav(await systemVoice({ text: "Hello." }));
    const more = decodeWav(await systemVoice({ text: "Hello. -v is not an option here, and Käse is a word.", language: "en" }));
    expect(one.rate).toBeGreaterThanOrEqual(16_000);
    expect(Math.max(...one.audio.slice(0, 200_000))).toBeGreaterThan(0.01);
    expect(more.audio.length / more.rate).toBeGreaterThan(one.audio.length / one.rate);
  }, 60_000);

  it.runIf(process.platform === "linux" && !has)("says how to get one where there is none", async () => {
    await expect(systemVoice({ text: "Hello." })).rejects.toThrow("eSpeak NG");
  });

  it("refuses what isn't a sentence or two", async () => {
    for (const text of [undefined, " ", "x".repeat(5001)]) await expect(systemVoice({ text })).rejects.toThrow("Invalid request.");
  });

  it("finds macOS's voices by their language", () => {
    const list = "Anna                de_DE    # Hallo! Ich heiße Anna.\nEddy (French (France)) fr_FR    # Bonjour, je m’appelle Eddy.\nnonsense\n";
    expect(macVoices(list)).toEqual([
      { name: "Anna", language: "de" },
      { name: "Eddy (French (France))", language: "fr" },
    ]);
  });
});
