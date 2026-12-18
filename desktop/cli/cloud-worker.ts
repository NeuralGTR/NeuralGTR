/**
 * `ngtr cloud-worker --invite-file <file> --dir <checkout>`: the tools-only worker a cloud sandbox runs
 * (docs/product/cloud-coding.md#the-worker). It reads its one-use invitation and deletes the file, checks the checkout
 * is at the run's commit, fences the process's network to its relay room, and answers allowlisted tool requests with
 * the desktop app's own tools (src/code/tools.ts) until the invitation expires. It never calls a model and reads no
 * account, keys or settings. What it prints goes to the sandbox's log: never the invitation or any output.
 */

import { execFile } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";

import { decodeInvitation, type Invitation, type WorkerTool } from "@/lib/cloud/protocol";
import { fenceNetwork, startWorker } from "@/lib/cloud/worker";
import { connectRelay } from "@/lib/pairing/relay-client";

import { gitStatus, listDir, readFileTool, type Project } from "../src/code/tools.js";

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

/** Runs one allowlisted tool in the checkout. Its arguments were checked by the worker (cleanArgs). */
export function workerTools(dir: string): (name: WorkerTool, args: Record<string, unknown>) => Promise<string> {
  // No sandbox inside the sandbox: the provider's machine is the boundary, and git_status needs no network.
  const p: Project = { root: dir, network: false, sandbox: false };
  return async (name, args) => {
    if (name === "git_status") return (await gitStatus(p)).output;
    if (name === "list_dir") return (await listDir(p, args as { path?: string; depth?: number })).output;
    return (await readFileTool(p, args as { path: string })).output;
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
