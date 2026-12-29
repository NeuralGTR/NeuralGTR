/**
 * The language ngtr speaks (docs/product/i18n.md#choosing-the-language): `--language` for one run, else the `/language`
 * choice kept in ngtr.json (cli/prefs.ts), else the terminal's (`envLocale`). Every translator in cli/ asks
 * `ngtrLocale` at each call, so words follow a change at once; text is therefore never read while a file loads
 * (eslint.config.js checks), as no catalog but English's is there yet.
 */

import { setCurrentLocale } from "@/lib/i18n/core";
import { matchLocale } from "@/lib/i18n/locale";
import { loadLocale, type Locale } from "@/messages";

import { envLocale } from "../src/i18n.js";

/** A language, or "auto" to follow the terminal. */
export type Language = Locale | "auto";

let saved: Language = "auto";
/** `--language`, until another one is picked. */
let forRun: Language | null = null;

export function ngtrLocale(): Locale {
  const l = forRun ?? saved;
  return l === "auto" ? envLocale() : l;
}

/** The choice in use: what the /language menu marks. */
export const currentLanguage = (): Language => forRun ?? saved;

/** Uses the saved choice, and `--language`'s when given (null takes it away); resolves once the words are loaded. */
export async function useLanguage(choice: Language, run: Language | null = forRun): Promise<void> {
  const next = run ?? choice;
  const locale = next === "auto" ? envLocale() : next;
  await loadLocale(locale);
  saved = choice;
  forRun = run;
  setCurrentLocale(locale);
}

/** A language as someone writes it (`de`, `pt_BR`, `zh`, `auto`), or null when there is none like it. */
export function parseLanguage(v: unknown): Language | null {
  if (typeof v !== "string") return null;
  const tag = v.trim().replace(/_/g, "-");
  return tag.toLowerCase() === "auto" ? "auto" : (matchLocale(tag) ?? null);
}

/**
 * Takes `--language <id>` out of the command line before anything else reads it, so it works with every command and
 * decides the language of the help and of errors too. What belongs to another program stays as it is: after `--`, and
 * the command given to `ngtr mcp add`.
 */
export function takeLanguage(argv: string[]): { argv: string[]; given: boolean; value?: string } {
  const add = argv.findIndex((a, i) => a === "mcp" && argv[i + 1] === "add");
  const ends = [argv.indexOf("--"), add < 0 ? -1 : add + 2].filter((i) => i >= 0);
  const at = argv.slice(0, Math.min(argv.length, ...ends)).findIndex((a) => a === "--language" || a.startsWith("--language="));
  if (at < 0) return { argv, given: false };
  const inline = argv[at].startsWith("--language=");
  return {
    argv: [...argv.slice(0, at), ...argv.slice(at + (inline ? 1 : 2))],
    given: true,
    value: inline ? argv[at].slice("--language=".length) : argv[at + 1],
  };
}
