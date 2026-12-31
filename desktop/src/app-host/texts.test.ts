/**
 * Every text of the app is either shown by the native app or its host, or listed with the reason it isn't
 * (unused-texts.ts), so that nothing is left out unnoticed.
 *
 * What the host uses is read from the files esbuild puts in its bundles, what the window uses from its Rust source.
 * How a file is read for them: web/src/lib/i18n/text-use.ts.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { build, type BuildOptions, type BuildResult } from "esbuild";
import { expect, it } from "vitest";

import { nativeHost, nativeHostChild } from "../../scripts/native-host.mjs";
import { workspaceBundle } from "../../scripts/workspace-bundle.mjs";
import { textsUsed } from "@/lib/i18n/text-use";

import { UNUSED } from "./unused-texts.js";

const root = path.resolve(import.meta.dirname, "..", "..", "..");
const desktop = path.join(root, "desktop");
const web = path.join(root, "web");
const catalogs = path.join(web, "src", "messages", "en");
/** The app's own; the others are the website's, the docs', the extensions', `ngtr`'s, the mails' and the admin console's. */
const CATALOGS = "account anywhere chat code common composer desktop errors localModels pairing settings share shortcuts sidebar ui updates".split(" ");

type Tree = { [key: string]: string | Tree };
const tree = Object.fromEntries(CATALOGS.map((c) => [c, JSON.parse(readFileSync(path.join(catalogs, `${c}.json`), "utf8")) as Tree]));
const texts: string[] = [];
/** The keys with texts below them. */
const parts = new Set<string>();
(function walk(at: Tree, key: string) {
  for (const [k, v] of Object.entries(at)) {
    const here = key ? `${key}.${k}` : k;
    if (typeof v === "string") texts.push(here);
    else {
      parts.add(here);
      walk(v, here);
    }
  }
})(tree, "");

async function bundled(options: BuildOptions): Promise<string[]> {
  const { metafile }: BuildResult = await build({ ...options, write: false, metafile: true, sourcemap: false, logLevel: "error", absWorkingDir: desktop });
  return Object.values(metafile!.outputs)
    .flatMap((o) => Object.entries(o.inputs))
    .filter(([file, { bytesInOutput }]) => bytesInOutput > 0 && /\.m?tsx?$/.test(file) && !file.includes("node_modules") && !file.includes("/messages/"))
    .map(([file]) => path.resolve(desktop, file));
}

/** The window's Rust source, without the made-up sessions of its samples, whose words are channels. */
const windowSource = () =>
  ["ngtr-app", "ngtr-native"].flatMap((crate) => {
    const src = path.join(root, "app", "crates", crate, "src");
    return readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".rs"))
      .map((f) => path.join(src, f));
  });

it("every text the window names is in the catalog", () => {
  const missing: string[] = [];
  let named = 0;
  for (const f of windowSource().filter((f) => !f.endsWith("sample.rs"))) {
    for (const [, key] of readFileSync(f, "utf8").matchAll(/"([a-zA-Z]+(?:\.\w+)+)"/g)) {
      if (!CATALOGS.includes(key!.split(".")[0]!)) continue;
      named++;
      // Whole, or after the part of the catalog its caller puts in front.
      if (!parts.has(key!) && !texts.some((t) => t === key || t.endsWith(`.${key}`))) missing.push(`${path.basename(f)}: ${key}`);
    }
  }
  expect(named).toBeGreaterThan(1000);
  expect(missing).toEqual([]);
});

it("every text the native app doesn't show has a reason, and every reason still holds", async () => {
  const host = await Promise.all([bundled(nativeHost), bundled(nativeHostChild), bundled(workspaceBundle)]);
  const rust = windowSource();
  const files = [...new Set(host.flat())].filter((f) => !f.endsWith("unused-texts.ts"));
  // Far fewer would mean that this test no longer finds them.
  expect(files.length).toBeGreaterThan(300);
  expect(rust.length).toBeGreaterThan(50);
  let unused = texts;
  for (const f of [...rust, ...files]) {
    const uses = textsUsed(readFileSync(f, "utf8"), f.endsWith(".rs"), parts);
    unused = unused.filter((key) => !uses(key));
  }

  const reasons = UNUSED.flatMap((r) => r.keys.trim().split(/\s+/));
  const covers = (reason: string, key: string) => (reason.endsWith("*") ? key.startsWith(reason.slice(0, -1)) : key === reason);
  expect(unused.filter((key) => !reasons.some((r) => covers(r, key))), "not shown by the native app: show it, or say why not in unused-texts.ts").toEqual([]);
  expect(reasons.filter((r) => !unused.some((key) => covers(r, key))), "shown now, or gone: take it out of unused-texts.ts").toEqual([]);
});
