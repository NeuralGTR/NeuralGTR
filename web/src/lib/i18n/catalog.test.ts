import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { IntlMessageFormat } from "intl-messageformat";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { DEFAULT_LOCALE, LOCALES, NAMESPACES, loadLocale, messagesFor } from "@/messages";

/**
 * Contracts of the message catalogs (docs/product/i18n.md#checks):
 * - every key the code asks for is a message in the English catalog, and every message is asked for somewhere;
 * - keys are written out in full at the call, so this scan (and a reader) can find them;
 * - every message is valid ICU MessageFormat, and every locale has the same keys and arguments as English.
 * TypeScript catches most of the first one already; this also covers keys typed loosely or via `as`.
 */

const SRC = path.resolve(import.meta.dirname, "../..");
const REPO = path.resolve(SRC, "../..");
const MESSAGES_DIR = path.join(SRC, "messages");
/** Code that reads the catalogs: the web app, the desktop app's main process and ngtr (desktop/src/i18n.ts), the extensions. */
const ROOTS = [SRC, ...["desktop/src", "desktop/cli", "extension/src", "vscode/src"].map((p) => path.join(REPO, p))];
/** Pages whose fixed words are `data-i18n` keys of a namespace (extension/src/pages/text.ts). */
const HTML_PAGES = { extension: path.join(REPO, "extension/public") };

/** Functions that return a translator; the first argument is the namespace (a dotted prefix). */
const FACTORIES = new Set(["useTranslations", "getTranslations", "translator"]);
/** Translator methods that take a key, besides calling it directly. */
const KEY_METHODS = new Set(["rich", "markup", "raw", "has"]);

type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.set(key, v);
    else for (const [kk, vv] of leaves(v, key)) out.set(kk, vv);
  }
  return out;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return p === MESSAGES_DIR || e.name === "node_modules" ? [] : sourceFiles(p);
    return /\.tsx?$/.test(e.name) && !/\.(test|d)\.tsx?$/.test(e.name) ? [p] : [];
  });
}

/** `{ "sidebar.chat.pin": "web/src/components/chat/sidebar.tsx:412" }` for every key used, and calls whose key isn't a literal. */
function usedKeys() {
  const used = new Map<string, string>();
  const dynamic: string[] = [];
  for (const file of ROOTS.flatMap(sourceFiles)) {
    const text = readFileSync(file, "utf8");
    if (![...FACTORIES].some((f) => text.includes(f))) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const where = (node: ts.Node) => `${path.relative(REPO, file)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
    // Translators are bound per scope; a name maps to its namespace within the function that declared it.
    const scopes: Map<string, string>[] = [new Map()];
    const lookup = (name: string) => scopes.findLast((s) => s.has(name))?.get(name);
    const factoryNamespace = (init: ts.Expression | undefined): string | undefined => {
      let e = init;
      if (e && ts.isAwaitExpression(e)) e = e.expression;
      if (!e || !ts.isCallExpression(e) || !ts.isIdentifier(e.expression) || !FACTORIES.has(e.expression.text)) return undefined;
      const arg = e.arguments[0];
      if (!arg) return "";
      if (ts.isStringLiteralLike(arg)) return arg.text;
      dynamic.push(`${where(arg)} (namespace)`);
      return undefined;
    };
    const visit = (node: ts.Node) => {
      const scoped = ts.isFunctionLike(node);
      if (scoped) scopes.push(new Map());
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        const ns = factoryNamespace(node.initializer);
        if (ns !== undefined) scopes.at(-1)!.set(node.name.text, ns);
      }
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        const name = ts.isIdentifier(callee)
          ? callee.text
          : ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && KEY_METHODS.has(callee.name.text)
            ? callee.expression.text
            : undefined;
        // `translator("chat")("media.stopped")` too, where the words are needed once.
        const ns = name === undefined ? (ts.isCallExpression(callee) ? factoryNamespace(callee) : undefined) : lookup(name);
        if (ns !== undefined) {
          const arg = node.arguments[0];
          if (arg && ts.isStringLiteralLike(arg)) used.set(ns ? `${ns}.${arg.text}` : arg.text, where(arg));
          else dynamic.push(where(node));
        }
      }
      ts.forEachChild(node, visit);
      if (scoped) scopes.pop();
    };
    visit(source);
  }
  for (const [ns, dir] of Object.entries(HTML_PAGES)) {
    for (const name of readdirSync(dir).filter((f) => f.endsWith(".html"))) {
      const text = readFileSync(path.join(dir, name), "utf8");
      for (const m of text.matchAll(/data-i18n(?:-[a-z-]+)?="([^"]+)"/g)) used.set(`${ns}.${m[1]}`, `${path.relative(REPO, path.join(dir, name))}`);
    }
  }
  // The extension's manifest names `manifest` messages as __MSG_key__ (extension/scripts/build.mjs writes _locales).
  for (const m of readFileSync(path.join(REPO, "extension/public/manifest.json"), "utf8").matchAll(/__MSG_(\w+)__/g)) {
    used.set(`extension.manifest.${m[1]}`, "extension/public/manifest.json");
  }
  // The VS Code extension's package.json names `package` messages as %key% (vscode/scripts/build.mjs writes package.nls.json).
  for (const m of readFileSync(path.join(REPO, "vscode/package.json"), "utf8").matchAll(/"%(\w+)%"/g)) used.set(`vscode.package.${m[1]}`, "vscode/package.json");
  // What only the native app says; its own tests check that the keys it reads are there.
  for (const file of [...rustFiles(path.join(REPO, "app/crates")), path.join(REPO, "app/packaging/mac.mjs")]) {
    const text = readFileSync(file, "utf8");
    const take = (key: string) => english.has(key) && !used.has(key) && used.set(key, path.relative(REPO, file));
    for (const m of text.matchAll(/"([a-z][\w-]*(?:\.\w+)+)"/g)) take(m[1]);
    // `format!("desktop.updates.{key}")`, with the keys as words of the same file.
    const words = [...text.matchAll(/"(\w+)"/g)].map((m) => m[1]);
    for (const m of text.matchAll(/"([a-z][\w-]*(?:\.\w+)*\.)\{\w*\}"/g)) for (const w of words) take(m[1] + w);
  }
  return { used, dynamic };
}

const rustFiles = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".rs") && f.split(path.sep)[1] === "src")
    .map((f) => path.join(dir, f));

const english = leaves(messagesFor(DEFAULT_LOCALE) as unknown as Tree);

describe("message catalogs", () => {
  const { used, dynamic } = usedKeys();

  it("finds the migrated code's keys (the scan works)", () => {
    expect(used.get("sidebar.chat.pin")).toMatch(/^web\/src\/components\/chat\/sidebar\.tsx:\d+$/);
    expect(used.get("desktop.localModels.badLink")).toMatch(/^desktop\/src\/local-core\.ts:\d+$/);
  });

  it("has a message for every key the code uses", () => {
    const missing = [...used].filter(([key]) => !english.has(key)).map(([key, at]) => `${key} (${at})`);
    expect(missing).toEqual([]);
  });

  it("uses every message it has", () => {
    expect([...english.keys()].filter((key) => !used.has(key))).toEqual([]);
  });

  it("writes every key out in full at the call", () => {
    expect(dynamic).toEqual([]);
  });

  it("registers every catalog file as a namespace", () => {
    const files = readdirSync(path.join(MESSAGES_DIR, DEFAULT_LOCALE)).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
    expect([...NAMESPACES].sort()).toEqual(files.sort());
  });

  it("has only valid ICU messages, and the same keys and arguments in every locale", async () => {
    // Loaded first: an unloaded locale reads as English and would pass without being checked.
    await Promise.all(LOCALES.map((l) => loadLocale(l)));
    const args = (message: string, locale: string) => {
      // Throws on a syntax error; the parsed form lists the arguments.
      const ast = new IntlMessageFormat(message, locale).getAst();
      const names = new Set<string>();
      const walk = (nodes: typeof ast) => {
        for (const n of nodes) {
          if ("value" in n && typeof n.value === "string" && n.type !== 0) names.add(n.value);
          if ("options" in n) for (const o of Object.values(n.options)) walk(o.value);
        }
      };
      walk(ast);
      return [...names].sort();
    };
    for (const locale of LOCALES) {
      expect(locale === DEFAULT_LOCALE || messagesFor(locale) !== messagesFor(DEFAULT_LOCALE), locale).toBe(true);
      const catalog = leaves(messagesFor(locale) as unknown as Tree);
      expect([...catalog.keys()].sort(), locale).toEqual([...english.keys()].sort());
      for (const [key, message] of catalog) expect(args(message, locale), `${locale} ${key}`).toEqual(args(english.get(key)!, DEFAULT_LOCALE));
    }
  });

  it("has no em dash in the app's words (docs/product/web.md#no-em-dashes)", () => {
    const found = NAMESPACES.flatMap((ns) => [...leaves(messagesFor(DEFAULT_LOCALE)[ns] as Tree, ns)]).filter(([, text]) => text.includes("—"));
    expect(found).toEqual([]);
  });
});
