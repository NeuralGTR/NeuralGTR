/**
 * The docs site's translations (docs/product/docs-site.md#translations): which pages each language has, and which were
 * translated from an English page that has changed since.
 *
 *   cd web
 *   node scripts/docs-translations.mts                       # every language: missing and out-of-date pages
 *   node scripts/docs-translations.mts --stamp de/memory     # after translating or updating a page: record the English it matches
 *
 * `--stamp` writes the English page's current fingerprint into the translation's `translated:` line. Stamp a page only
 * once its text matches the English page; until then the site shows it with an out-of-date notice.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { parseDoc, translationSource, type DocPage } from "../src/lib/docs/pages.ts";
import { DEFAULT_LOCALE, LOCALES } from "../src/messages/locales.ts";

const DIR = path.join(import.meta.dirname, "..", "content", "docs");

function read(file: string, slug: string): DocPage {
  const parsed = parseDoc(readFileSync(file, "utf8"));
  if (!parsed.ok) throw new Error(`${path.relative(DIR, file)}: ${parsed.error}`);
  return { slug, ...parsed.meta, body: parsed.body };
}

const english = new Map(
  readdirSync(DIR)
    .filter((f) => f.endsWith(".md"))
    .map((f) => [f.slice(0, -3), read(path.join(DIR, f), f.slice(0, -3))]),
);

const { values } = parseArgs({ options: { stamp: { type: "string", multiple: true } } });

if (values.stamp?.length) {
  for (const target of values.stamp) {
    const [locale, slug] = target.split("/");
    const file = path.join(DIR, locale ?? "", `${slug}.md`);
    const source = slug ? english.get(slug) : undefined;
    if (!source || !existsSync(file)) throw new Error(`No translation ${target}: give <locale>/<slug>, e.g. de/memory.`);
    read(file, slug); // must parse
    const text = readFileSync(file, "utf8");
    const line = `translated: ${translationSource(source)}`;
    const next = /^translated:.*$/m.test(text) ? text.replace(/^translated:.*$/m, line) : text.replace(/\n---\n/, `\n${line}\n---\n`);
    writeFileSync(file, next);
    console.log(`${target}: stamped`);
  }
} else {
  for (const locale of LOCALES.filter((l) => l !== DEFAULT_LOCALE)) {
    const dir = path.join(DIR, locale);
    const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".md")) : [];
    const outdated = files.map((f) => f.slice(0, -3)).filter((s) => read(path.join(dir, `${s}.md`), s).translated !== translationSource(english.get(s)!));
    const missing = [...english.keys()].filter((s) => !files.includes(`${s}.md`));
    console.log(`${locale}: ${files.length}/${english.size} translated${outdated.length ? `; out of date: ${outdated.join(", ")}` : ""}${missing.length ? `; missing: ${missing.join(", ")}` : ""}`);
  }
}
