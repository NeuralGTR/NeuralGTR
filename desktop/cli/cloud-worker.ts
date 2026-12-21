/**
 * `ngtr cloud-worker --invite-file <file> --dir <checkout>`: the tools-only worker a cloud sandbox runs
 * (docs/product/cloud-coding.md#the-worker). It reads its one-use invitation and deletes the file, checks the checkout
 * is at the run's commit, fences the process's network to its relay room, and answers allowlisted tool requests with
 * the desktop app's own tools (src/code/tools.ts) until the invitation expires; commands only in the command sandbox. It never calls a model and reads no
 * account, keys or settings. What it prints goes to the sandbox's log: never the invitation or any output.
 */

import { execFile } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";

import { decodeInvitation, type Invitation } from "@/lib/cloud/protocol";
import { WORKER_COMMANDS, type WorkerTool } from "@/lib/cloud/worker-tools";
import { fenceNetwork, startWorker } from "@/lib/cloud/worker";
import { connectRelay } from "@/lib/pairing/relay-client";

import {
  applyPatch,
  deleteFile,
  editFile,
  gitDiff,
  gitLog,
  gitStatus,
  globTool,
  grepTool,
  listDir,
  moveFile,
  multiEdit,
  outlineTool,
  readBackground,
  readFileTool,
  readFilesTool,
  runCommand,
  sandboxAvailable,
  startBackground,
  stopBackground,
  writeFileTool,
  type Project,
} from "../src/code/tools.js";
import { ToolError } from "../src/code/rules.js";

/** The invitation in the file, which is deleted whatever it holds: it is used once. */
export function takeInvitation(file: string): Invitation | null {
  try {
    return decodeInvitation(readFileSync(file, "utf8"));
  } finally {
    rmSync(file, { force: true });
  }
}

/** The commit the checkout is at, or "" when it isn't a git checkout. */
export const checkoutHead = (dir: string) =>
  new Promise<string>((resolve) => execFile("git", ["-C", dir, "rev-parse", "HEAD"], { timeout: 30_000 }, (err, out) => resolve(err ? "" : out.trim())));

type Args = Record<string, unknown>;

/** The worker's tools, by name: the desktop app's own implementations, which keep every path inside the checkout. */
const TOOLS: Record<WorkerTool, (p: Project, a: Args) => Promise<{ output: string }>> = {
  git_status: (p) => gitStatus(p),
  list_dir: (p, a) => listDir(p, a as { path?: string; depth?: number }),
  read_file: async (p, a) => {
    const r = await readFileTool(p, a as { path: string });
    // The room carries text only (lib/cloud/protocol.ts), so a picture is refused rather than promised.
    if (r.image) throw new ToolError("Pictures can't be opened from the cloud computer.");
    return r;
  },
  read_files: (p, a) => readFilesTool(p, a as { files: { path: string }[] }),
  outline: (p, a) => outlineTool(p, a as { path: string }),
  glob: (p, a) => globTool(p, a as { pattern: string }),
  grep: (p, a) => grepTool(p, a as { pattern: string }),
  git_diff: (p, a) => gitDiff(p, a),
  git_log: (p, a) => gitLog(p, a),
  edit_file: (p, a) => editFile(p, a as { path: string; old_string: string; new_string: string }),
  multi_edit: (p, a) => multiEdit(p, a as { path: string; edits: { old_string: string; new_string: string }[] }),
  write_file: (p, a) => writeFileTool(p, a as { path: string; content: string }),
  apply_patch: (p, a) => applyPatch(p, a as { patch: string }),
  move_file: (p, a) => moveFile(p, a as { from: string; to: string }),
  delete_file: (p, a) => deleteFile(p, a as { path: string }),
  run_command: (p, a) => runCommand(p, a as { command: string; timeout_ms?: number }),
  start_background: (p, a) => startBackground(p, a as { command: string }),
  read_background: (p, a) => readBackground(p, a as { id: string }),
  stop_background: (p, a) => stopBackground(p, a as { id: string }),
};

/** Why commands can't run here: the sandbox's own command sandbox (bubblewrap) is missing. */
export const NO_COMMAND_SANDBOX = "Commands can't run on this cloud computer: it has no command sandbox (bubblewrap), and they never run without one.";

/**
 * Runs one allowlisted tool in the checkout. Its arguments were checked by the worker (cleanArgs). Commands run in the
 * desktop app's command sandbox (bubblewrap on Linux) with the network off, inside the provider's sandbox: they can
 * write only the checkout and reach nothing, not even the relay, so a command can't take the worker's place. Without
 * that sandbox they are refused, never run as the worker. The file tools run in the worker's own process.
 */
export function workerTools(dir: string): (name: WorkerTool, args: Args) => Promise<string> {
  const p: Project = { root: dir, network: false, sandbox: true };
  return async (name, args) => {
    if (WORKER_COMMANDS.has(name) && !sandboxAvailable()) throw new Error(NO_COMMAND_SANDBOX);
    return (await TOOLS[name](p, args)).output;
  };
}

export async function cloudWorker(argv: string[]): Promise<number> {
  const flag = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const file = flag("--invite-file");
  const dirArg = flag("--dir");
  if (!file || !dirArg) {
    process.stderr.write("usage: ngtr cloud-worker --invite-file <file> --dir <checkout>\n");
    return 2;
  }
  const invite = takeInvitation(file);
  if (!invite) {
    process.stderr.write("cloud-worker: the invitation isn't one\n");
    return 2;
  }
  if (Date.now() >= invite.expiresAt) {
    process.stderr.write("cloud-worker: the invitation has expired\n");
    return 2;
  }
  const dir = path.resolve(dirArg);
  const head = await checkoutHead(dir);
  // Everything in this process from here on reaches only the run's room.
  globalThis.fetch = fenceNetwork(invite.origin, invite.room, globalThis.fetch.bind(globalThis));
  process.stderr.write(`cloud-worker: run ${invite.run}, waiting for the user's side\n`);
  const end = await startWorker({ invite, head, run: workerTools(dir), connect: connectRelay }).done;
  process.stderr.write(`cloud-worker: stopped (${end})\n`);
  return end === "wrong-commit" ? 3 : 0;
}
