import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_LOCALE, LOCALE_NAMES, LOCALES } from "@/messages/locales";

/**
 * The README is translated into every UI language (docs/product/i18n.md#translations): each one exists and starts with
 * the same line of links to all of them.
 */
const root = path.resolve(__dirname, "../../../..");
const fileOf = (l: string) => (l === DEFAULT_LOCALE ? "README.md" : `README.${l}.md`);
const links = `<p align="center">${LOCALES.map((l) => `<a href="${fileOf(l)}">${LOCALE_NAMES[l]}</a>`).join(" · ")}</p>`;

describe("translated READMEs", () => {
  it.each(LOCALES)("%s has its README with the language links", (locale) => {
    expect(readFileSync(path.join(root, fileOf(locale)), "utf8")).toContain(links);
  });
});
