/**
 * The project tools NeuralGTR Code's agent calls (read, edit, search, commands, git, background commands, the
 * terminal), run with the hooks around them, and after an edit the project's formatter and language server. Shared by the app's IPC
 * handler (host.ts, which adds the sender check and the approval of a project's hooks) and by `ngtr`'s in-process
 * host (local-calls.ts). Plain Node: nothing here touches Electron.
 */

import { readFileSync } from "node:fs";

import { COMMAND_TOOLS, NO_SANDBOX } from "@/lib/agent/tools";

import { managedPolicy, policyRefusal } from "../managed-policy.js";
import { blocks, hookMatches, hookNote, runHook, type Hook, type HookEvent } from "./hooks.js";
import { formatFile } from "./format.js";
import { diagnoseFile } from "./lsp.js";
import { ToolError } from "./rules.js";
import { listReferences, referenceTool } from "./references.js";
import { skillTool } from "./skills.js";
import { readTerminalTool } from "./terminal.js";
import {
  applyPatch,
  deleteFile,
  editFile,
  gitBlame,
  gitBranch,
  gitCommitTool,
  gitDiff,
  gitLog,
  gitStatus,
  globTool,
  grepTool,
  listDir,
  locate,
  moveFile,
  multiEdit,
  readBackground,
  readFileTool,
  readFilesTool,
  outlineTool,
  runCommand,
  sandboxed,
  showArtifact,
  startBackground,
  stopBackground,
  writeFileTool,
  writeMedia,
  type EditResult,
  type Project,
  type ToolResult,
} from "./tools.js";

type Args = Record<string, unknown>;
type ProjectWithId = Project & { id: string };

const TOOLS: Record<string, (p: ProjectWithId, a: Args, signal: AbortSignal) => Promise<ToolResult>> = {
  read_file: (p, a) => readFileTool(p, a as { path: string }),
  read_files: (p, a) => readFilesTool(p, a as { files: { path: string }[] }),
  outline: (p, a) => outlineTool(p, a as { path: string }),
  skill: (p, a) => skillTool(p, a as { name?: string; file?: string }),
  list_dir: (p, a) => listDir(p, a as { path?: string; depth?: number }),
  glob: (p, a) => globTool(p, a as { pattern: string }),
  grep: (p, a) => grepTool(p, a as { pattern: string }),
  edit_file: (p, a) => editFile(p, a as { path: string; old_string: string; new_string: string }),
  write_file: (p, a) => writeFileTool(p, a as { path: string; content: string }),
  run_command: (p, a, signal) => runCommand(p, a as { command: string }, signal),
  git_status: (p) => gitStatus(p),
  git_diff: (p, a) => gitDiff(p, a as { staged?: boolean; path?: string; ref?: string; stat?: boolean; everything?: boolean }),
  apply_patch: (p, a) => applyPatch(p, a as { patch: string }),
  multi_edit: (p, a) => multiEdit(p, a as { path: string; edits: { old_string: string; new_string: string }[] }),
  move_file: (p, a) => moveFile(p, a as { from: string; to: string }),
  delete_file: (p, a) => deleteFile(p, a as { path: string }),
  git_log: (p, a) => gitLog(p, a as { count?: number }),
  git_blame: (p, a) => gitBlame(p, a as { path: string; start?: number; end?: number }),
  git_commit: (p, a) => gitCommitTool(p, a as { message: string }),
  git_branch: (p, a) => gitBranch(p, a as { name?: string; create?: boolean }),
  start_background: (p, a) => startBackground(p, a as { command: string }),
  read_background: (p, a) => readBackground(p, a as { id: string }),
  stop_background: (p, a) => stopBackground(p, a as { id: string }),
  read_terminal: (p, a) => readTerminalTool(p, a as { lines?: number }),
  show_artifact: (p, a) => showArtifact(p, a as { path: string; title?: string }),
  write_media: (p, a) => writeMedia(p, a as { path: string; data: string }),
  // Read-only, outside the project (docs/product/code.md#references); a project's list counts once it is approved.
  reference: async (p, a, signal) => referenceTool((await listReferences(p)).references, a, signal),
};

export const isTool = (name: string) => Object.hasOwn(TOOLS, name);

export async function runHooks(p: Project, hooks: Hook[], event: HookEvent, payload: Record<string, unknown>, signal?: AbortSignal) {
  const out = [];
  for (const h of hooks) if (hookMatches(h, event, typeof payload.tool === "string" ? payload.tool : undefined)) out.push(await runHook(p, h, event, payload, signal));
  return out;
}

export interface CallOptions {
  /** After an edit, from Settings → Code: the project's formatter, and its language server's diagnostics. */
  format: boolean;
  diagnostics: boolean;
  /** An automation's agent asks: no one is watching, so its commands run only in the sandbox. */
  unattended?: boolean;
}

/** One tool call. A before_tool hook that exits 2 blocks it; other hook output is added to the result. */
export async function runTool(p: ProjectWithId, hooks: Hook[], name: string, args: Args, signal: AbortSignal, o: CallOptions): Promise<ToolResult> {
  const tool = TOOLS[name];
  if (!tool) throw new ToolError(`Unknown tool ${name}.`);
  // Your organization's managed policy (docs/product/code.md#managed-policy), checked here where the call runs, so
  // neither the page nor the agent host can skip it.
  const refused = policyRefusal(managedPolicy(), name, args);
  if (refused) throw new ToolError(refused);
  // By the project this very command runs in: what the automation or its session remembers may be older than the user's switch.
  if (o.unattended && COMMAND_TOOLS.has(name) && !sandboxed(p)) throw new ToolError(NO_SANDBOX);
  const notes: string[] = [];
  for (const r of await runHooks(p, hooks, "before_tool", { tool: name, args }, signal)) {
    if (blocks(r)) throw new ToolError(`A hook blocked this call.\n${hookNote(r)}`);
    if (r.code !== 0) notes.push(hookNote(r));
  }
  const result = await tool(p, args, signal);
  for (const r of await runHooks(p, hooks, "after_tool", { tool: name, args, result: result.output.slice(0, 20_000) }, signal)) if (r.code !== 0) notes.push(hookNote(r));
  // The project's formatter on each file the tool wrote (format.ts), unless turned off in Settings → Code.
  const written = (result.edits ?? (result.edit ? [result.edit] : [])).filter((e) => e.after);
  // A file in one of the project's other folders is formatted and checked as part of that folder (its own config files,
  // its own language server).
  const inFolder = (e: EditResult) => {
    const at = locate(p, e.path);
    return { p: at.root === p.root ? p : { ...p, root: at.root, id: `${p.id}\u0000${at.root}` }, rel: at.rel };
  };
  if (o.format) for (const e of written) {
    const f = inFolder(e);
    const note = await formatFile(f.p, f.rel);
    if (note) notes.push(note);
  }
  // Then the language server checks what is there now (lsp.ts), so the agent sees a type error right away.
  if (o.diagnostics) for (const e of written) {
    const f = inFolder(e);
    const note = await diagnoseFile(f.p, f.rel, signal);
    if (note) notes.push(note);
  }
  // A formatter or hook may have changed a file the tool just wrote: show the diff of what is there now.
  const now = (e: EditResult): EditResult => {
    if (!e.after) return e;
    try {
      return { ...e, after: readFileSync(locate(p, e.path).abs, "utf8") };
    } catch {
      return e; // keep the tool's own view
    }
  };
  if (result.edits) result.edits = result.edits.map(now);
  if (result.edit) result.edit = result.edits?.[0] ?? now(result.edit);
  return notes.length ? { ...result, output: `${result.output}\n\n${notes.join("\n\n")}` } : result;
}

/** turn_end hooks: one that exits 2 sends its output back to the agent (`feedback`), which goes on. */
export async function turnEndHooks(p: Project, hooks: Hook[], reply: string): Promise<{ feedback: string | null; notes: string[] }> {
  const runs = await runHooks(p, hooks, "turn_end", { reply: reply.slice(0, 20_000) });
  const blocked = runs.filter(blocks);
  return { feedback: blocked.length ? blocked.map(hookNote).join("\n\n") : null, notes: runs.filter((r) => r.code !== 0 && !blocks(r)).map(hookNote) };
}
