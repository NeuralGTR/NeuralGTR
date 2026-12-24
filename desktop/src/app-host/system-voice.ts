/**
 * The computer's own voice, as a WAV file the window plays (docs/product/desktop-core.md#reading-aloud): macOS's `say`,
 * Windows's speech engine and eSpeak NG on Linux. The text goes in through stdin, so it never shows in the list of
 * programs, and nothing leaves the computer.
 */

import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { translator } from "@/lib/i18n/core";

import { commandEnv } from "../code/rules.js";

/** Far more than a sentence, which is what is asked for at a time. */
const MAX_TEXT = 5000;
const MAX_SOUND = 64 * 1024 * 1024;
const TIMEOUT_MS = 60_000;

/** Reads stdin and writes a WAV file to stdout, in a voice for the language when there is one. */
const WINDOWS = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$in = New-Object IO.StreamReader([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$text = $in.ReadToEnd()
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
if ($env:NGTR_VOICE_LANGUAGE) {
  $fits = $voice.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq $env:NGTR_VOICE_LANGUAGE } | Select-Object -First 1
  if ($fits) { $voice.SelectVoice($fits.VoiceInfo.Name) }
}
$wav = New-Object IO.MemoryStream
$voice.SetOutputToWaveStream($wav)
$voice.Speak($text)
$voice.Dispose()
$bytes = $wav.ToArray()
$out = [Console]::OpenStandardOutput()
$out.Write($bytes, 0, $bytes.Length)
$out.Flush()
`;

/** Runs one of them with the text on stdin; what it writes. Null when there is no such program. */
function run(program: string, args: string[], text: string, more: Record<string, string> = {}): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { env: { ...commandEnv(process.env, os.homedir()), ...more }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, timeout: TIMEOUT_MS });
    const out: Buffer[] = [];
    let size = 0;
    let said = "";
    child.stdout.on("data", (d: Buffer) => {
      size += d.length;
      if (size > MAX_SOUND) return void child.kill();
      out.push(d);
    });
    child.stderr.on("data", (d: Buffer) => (said = (said + d.toString()).slice(-500)));
    child.on("error", (e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? resolve(null) : reject(e)));
    child.on("close", (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(said.trim() || `The voice ended with ${code}.`))));
    // It may end before it has read everything.
    child.stdin.on("error", () => undefined);
    child.stdin.end(text);
  });
}

let voices: Promise<{ name: string; language: string }[]> | null = null;

/** macOS's voices: a name, a locale and a sample on each line. */
export const macVoices = (list: string) =>
  list.split("\n").flatMap((line) => {
    const m = /^(.+?)\s+([a-z]{2,3})_\w+\s+#/.exec(line);
    return m ? [{ name: m[1], language: m[2] }] : [];
  });

async function mac(text: string, language: string | null): Promise<Buffer | null> {
  const say = "/usr/bin/say";
  voices ??= run(say, ["-v", "?"], "").then((list) => macVoices(list?.toString() ?? ""), () => []);
  const voice = language ? (await voices).find((v) => v.language === language) : undefined;
  // `say` only writes to a file it can go back in.
  const dir = await mkdtemp(path.join(os.tmpdir(), "ngtr-voice-"));
  try {
    const file = path.join(dir, "said.wav");
    // `[[...]]` gives `say` orders, such as another speed; in a reply it is only text.
    await run(say, [...(voice ? ["-v", voice.name] : []), "-o", file, "--file-format=WAVE", "--data-format=LEI16@22050", "-f", "-"], text.replaceAll("[[", "[ ["));
    return await readFile(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Text as a WAV file. `language`: what it is in (ISO 639-1); without one, or without a voice for it, the computer's own voice reads it. */
export async function systemVoice(a: { text?: unknown; language?: unknown }): Promise<Uint8Array> {
  if (typeof a.text !== "string" || !a.text.trim() || a.text.length > MAX_TEXT) throw new Error("Invalid request.");
  const language = typeof a.language === "string" && /^[a-z]{2}$/.test(a.language) ? a.language : null;
  let wav: Buffer | null;
  if (process.platform === "darwin") wav = await mac(a.text, language);
  else if (process.platform === "win32") {
    const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const script = Buffer.from(WINDOWS, "utf16le").toString("base64");
    wav = await run(powershell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", script], a.text, language ? { NGTR_VOICE_LANGUAGE: language } : {});
  } else {
    const own = language ?? /^[a-z]{2}(?=[_.]|$)/.exec(process.env.LANG ?? "")?.[0] ?? "en";
    const args = ["-v", own, "--stdin", "--stdout"];
    wav = await run("espeak-ng", args, a.text).catch(() => run("espeak-ng", args.slice(2), a.text as string));
  }
  if (!wav?.length) throw new Error(translator("desktop")("host.noVoice"));
  return new Uint8Array(wav);
}
