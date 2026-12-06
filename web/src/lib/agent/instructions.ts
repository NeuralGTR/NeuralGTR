/**
 * AGENTS.md files in subfolders (docs/product/desktop.md#project-instructions-agentsmd-first): the first time a tool touches a file below
 * one, its text is added to that tool's result, so every model sees the folder's own rules right when it
 * works there, without having to look for them. Each file is added once per session.
 */

import type { AgentItem } from "./loop";
import { patchPaths } from "./tools";

/** The tools whose path arguments point at files or folders in the project. */
const PATH_ARGS: Record<string, string[]> = {
  read_file: ["path"],
  outline: ["path"],
  list_dir: ["path"],
  edit_file: ["path"],
  multi_edit: ["path"],
  write_file: ["path"],
  delete_file: ["path"],
  move_file: ["from", "to"],
  glob: ["path"],
  grep: ["path"],
};

export function touchedPaths(name: string, args: Record<string, unknown>): string[] {
  if (name === "apply_patch") return patchPaths(String(args.patch ?? ""));
  if (name === "read_files" && Array.isArray(args.files))
    return args.files.map((f) => (f && typeof f === "object" ? (f as { path?: unknown }).path : undefined)).filter((v): v is string => typeof v === "string" && !!v.trim());
  return (PATH_ARGS[name] ?? []).map((k) => args[k]).filter((v): v is string => typeof v === "string" && !!v.trim() && v !== ".");
}

const MARK = /\[Instructions from (\S*AGENTS\.md)\b/g;

/** The AGENTS.md files already shown in this session (from the tool results so far). */
export function shownInstructions(items: AgentItem[]): Set<string> {
  const seen = new Set<string>();
  for (const it of items) if (it.kind === "tool" && it.output) for (const m of it.output.matchAll(MARK)) seen.add(m[1]);
  return seen;
}

/** A tool's output with the AGENTS.md files it hasn't shown yet added after it (and marked as shown). */
export function withInstructions(output: string, found: { path: string; text: string }[], seen: Set<string>): string {
  const fresh = found.filter((f) => !seen.has(f.path));
  if (!fresh.length) return output;
  for (const f of fresh) seen.add(f.path);
  const blocks = fresh.map((f) => {
    const dir = f.path.replace(/[\\/]?AGENTS\.md$/, "") || ".";
    return `[Instructions from ${f.path}, for files in ${dir}/. Follow them when working there:]\n${f.text.trim()}`;
  });
  return `${output}\n\n${blocks.join("\n\n")}`;
}
