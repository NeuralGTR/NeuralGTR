import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const SRC = path.join(__dirname, "..");

/** The files whose exports a layout uses between <head> and </head>. */
function usedInHead(layout: string): string[] {
  const head = /<head>([\s\S]*?)<\/head>/.exec(layout)?.[1].replace(/\{\/\*[\s\S]*?\*\/\}/g, "") ?? "";
  return [...layout.matchAll(/import\s+(?!type\b)([^;]*?)\s+from\s+"@\/([^"]+)"/g)]
    .filter(([, names]) => (names.match(/[A-Za-z_$][\w$]*/g) ?? []).some((name) => new RegExp(`(?<![\\w$])${name}(?![\\w$])`).test(head)))
    .map(([, , file]) => [".ts", ".tsx"].map((end) => path.join(SRC, file + end)).find(existsSync) ?? file);
}

test("nothing in the root layout's <head> waits for a client file, which can leave a page at its loading screen for good", () => {
  const files = usedInHead(readFileSync(path.join(SRC, "app", "[locale]", "layout.tsx"), "utf8"));
  expect(files.length).toBeGreaterThan(0);
  expect(files.filter((file) => /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/.*\n\s*)*["']use client["']/.test(readFileSync(file, "utf8")))).toEqual([]);
});
