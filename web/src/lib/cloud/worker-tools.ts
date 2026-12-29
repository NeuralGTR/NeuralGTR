/**
 * The tools a cloud computer's worker runs (docs/product/cloud-coding.md#the-worker) and how long a run lives, kept
 * apart from protocol.ts so the agent host and its tool list (lib/agent/host.ts, tools.ts) can name them without
 * loading the pairing's cryptography into the page.
 */

/** How long a run lives: the provider's hard expiry, the broker's reservation, what the screens say. */
export const RUN_MS = 30 * 60_000;

/**
 * The tools the worker runs. Version 1's screen uses the first three (read-only, `git_status` the one command); an
 * agent session on the cloud computer (docs/product/cloud-coding.md#sessions-on-the-cloud-computer) also reads, edits
 * and runs commands, each under the session's permission mode on the user's side. Anything else is refused, and each
 * tool takes only the arguments `cleanArgs` lets through.
 */
export const WORKER_TOOLS = [
  "git_status",
  "list_dir",
  "read_file",
  "read_files",
  "outline",
  "glob",
  "grep",
  "git_diff",
  "git_log",
  "edit_file",
  "multi_edit",
  "write_file",
  "apply_patch",
  "move_file",
  "delete_file",
  "run_command",
  "start_background",
  "read_background",
  "stop_background",
] as const;
export type WorkerTool = (typeof WORKER_TOOLS)[number];
/** The worker's tools that run a program: only inside the worker's own command sandbox, with the network off. */
export const WORKER_COMMANDS: ReadonlySet<string> = new Set(["run_command", "start_background"]);
export const isWorkerTool = (s: unknown): s is WorkerTool => typeof s === "string" && (WORKER_TOOLS as readonly string[]).includes(s);
