/**
 * Which texts of the catalogs a source file uses, for the tests that find texts nothing shows (catalog.test.ts;
 * desktop/src/app-host/texts.test.ts). A text counts as used by a file that names its key: whole, after the part of the
 * catalog the file reads (`translator("chat")`), or put together from words the file has (`` `state.${status}` ``,
 * `format!("{name}Hint")`).
 */

const escaped = (s: string) => s.replace(/[.*+?^()|[\]\\{}$]/g, "\\$&");
const HOLE = "([\\w.-]+)";

/** `parts` are the keys with texts below them. */
export function textsUsed(source: string, rust: boolean, parts: ReadonlySet<string>): (key: string) => boolean {
  const words = new Set<string>();
  const patterns: RegExp[] = [];
  const from = new Set([""]);
  const strings = [...source.matchAll(/"((?:[^"\\\n]|\\.)*)"/g), ...(rust ? [] : source.matchAll(/`([^`\n]*)`/g))].map((m) => m[1]!);
  for (const s of strings) {
    const holes = rust ? /\{\w*\}/ : /\$\{[^}]*\}/;
    if (/^[\w.-]+$/.test(s)) words.add(s);
    else if (holes.test(s) && !/\s/.test(s.replaceAll(new RegExp(holes, "g"), ""))) {
      const between = s.split(new RegExp(holes, "g"));
      if (rust && between.length === 2 && between[1] === "" && parts.has(between[0]!.replace(/\.$/, ""))) from.add(between[0]!);
      // A pattern with nothing but holes would be any word.
      if (between.join("").replace(/\W/g, "").length > 1) patterns.push(new RegExp(`^${between.map(escaped).join(HOLE)}$`));
    }
  }
  // The keys of an object, and an enum's variants, which name a text by their own name.
  for (const m of source.matchAll(rust ? /\b([A-Z]\w+)\b/g : /\b(\w+)\s*:/g)) words.add(rust ? m[1]![0]!.toLowerCase() + m[1]!.slice(1) : m[1]!);
  if (rust) for (const w of words) if (w.includes(".") && parts.has(w)) from.add(`${w}.`);
  if (!rust) for (const m of source.matchAll(/(?:translator|useTranslations|Translator<?)\(?<?"(\w+(?:\.\w+)*)"/g)) from.add(`${m[1]}.`);
  return (key) =>
    [...from].some((f) => {
      if (!key.startsWith(f)) return false;
      const rest = key.slice(f.length);
      return words.has(rest) || patterns.some((p) => p.exec(rest)?.slice(1).every((w) => words.has(w)) ?? false);
    });
}
