/**
 * Formatters after the agent's edits (docs/product/code.md#formatters): when a file tool writes a file, the
 * project's own formatter for it runs on that file, so the agent's code matches the project's style without a
 * hook. A formatter only runs where the project already uses it (its config file, or the language's standard
 * tool), from the project's own install where there is one, in the same sandbox as the agent's commands.
 */

import { existsSync, readFileSync } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";

import { NOT_FORMATTED } from "@/lib/agent/tools";

import { clip, commandEnv } from "./rules.js";
import { commandPolicy, run, outsideAlone, sandboxArgv, sandboxed, type Project } from "./tools.js";

export interface Formatter {
  name: string;
  /** The program, as a full path. */
  program: string;
  /** The arguments before the file. */
  args: string[];
}

const PRETTIER_EXT = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".mts", ".cts", ".json", ".css", ".scss", ".less", ".md", ".mdx", ".html", ".vue", ".svelte", ".yaml", ".yml"]);
const PRETTIER_CONFIG = [".prettierrc", ".prettierrc.json", ".prettierrc.yaml", ".prettierrc.yml", ".prettierrc.json5", ".prettierrc.js", ".prettierrc.cjs", ".prettierrc.mjs", ".prettierrc.toml", "prettier.config.js", "prettier.config.cjs", "prettier.config.mjs", "prettier.config.ts"];

const read = (file: string) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

/** A program on the commands' PATH (commandEnv), or null. */
function onPath(root: string, name: string): string | null {
  for (const dir of (commandEnv(process.env, root).PATH ?? "").split(":")) {
    const full = path.join(dir, name);
    if (dir && existsSync(full)) return full;
  }
  return null;
}

/**
 * The formatter for a file in the project, or null. Prettier and Ruff only when the project configures them
 * (a config file, a `prettier` key in package.json, `[tool.ruff]` in pyproject.toml) and Prettier only from the
 * project's own node_modules; gofmt and rustfmt are their languages' standard and run when installed (rustfmt only
 * in a Cargo project, with its edition).
 */
export function pickFormatter(root: string, rel: string): Formatter | null {
  const ext = path.extname(rel).toLowerCase();
  const at = (f: string) => path.join(root, f);
  if (PRETTIER_EXT.has(ext)) {
    const bin = at("node_modules/.bin/prettier");
    let pkg: Record<string, unknown> = {};
    try {
      pkg = JSON.parse(read(at("package.json")) || "{}") as Record<string, unknown>;
    } catch {
      // not JSON: no prettier key
    }
    const configured = PRETTIER_CONFIG.some((f) => existsSync(at(f))) || "prettier" in pkg;
    return configured && existsSync(bin) ? { name: "prettier", program: bin, args: ["--write", "--log-level", "warn"] } : null;
  }
  if (ext === ".py" || ext === ".pyi") {
    const configured = existsSync(at("ruff.toml")) || existsSync(at(".ruff.toml")) || /^\[tool\.ruff[\].]/m.test(read(at("pyproject.toml")));
    if (!configured) return null;
    const bin = [".venv/bin/ruff", "venv/bin/ruff"].map(at).find((f) => existsSync(f)) ?? onPath(root, "ruff");
    return bin ? { name: "ruff", program: bin, args: ["format"] } : null;
  }
  if (ext === ".go") {
    const bin = onPath(root, "gofmt");
    return bin ? { name: "gofmt", program: bin, args: ["-w"] } : null;
  }
  if (ext === ".rs") {
    const cargo = read(at("Cargo.toml"));
    const bin = cargo ? onPath(root, "rustfmt") : null;
    const edition = /^\s*edition\s*=\s*"(\d{4})"/m.exec(cargo)?.[1] ?? "2021";
    return bin ? { name: "rustfmt", program: bin, args: ["--edition", edition] } : null;
  }
  return null;
}

/**
 * Formats a file the agent just wrote. Returns a note for the tool result (what changed, or why the formatter
 * failed), or null when nothing applies or the file was already formatted. Never throws: the edit stands either way.
 */
export async function formatFile(p: Project, rel: string): Promise<string | null> {
  const f = pickFormatter(p.root, rel);
  if (!f) return null;
  // Its settings can be code (`.prettierrc.js`), and so can the program itself, in the project's own folder.
  if (outsideAlone(p)) return `[${f.name} didn't run: ${NOT_FORMATTED}]`;
  const root = await realpath(p.root);
  const abs = path.join(root, rel);
  const before = await readFile(abs, "utf8").catch(() => null);
  if (before === null) return null;
  const env = commandEnv(process.env, root);
  try {
    const [cmd, args] = sandboxed(p) ? sandboxArgv(await commandPolicy(p, root, false), [f.program, ...f.args, abs]) : [f.program, [...f.args, abs]];
    const r = await run(cmd, args, { cwd: root, env, timeoutMs: 20_000 });
    if (r.timedOut) return `[${f.name} didn't finish within 20 s; the file is as you wrote it.]`;
    if (r.code !== 0) return `[${f.name} couldn't format ${rel} (exit ${r.code}): ${clip((r.stderr || r.stdout).trim(), 400)}]`;
  } catch (e) {
    return `[${f.name} didn't run: ${e instanceof Error ? e.message : String(e)}]`;
  }
  const after = await readFile(abs, "utf8").catch(() => before);
  return after === before ? null : `[Formatted with ${f.name}. The file changed, so read it again before editing the same lines.]`;
}
