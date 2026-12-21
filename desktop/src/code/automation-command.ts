/**
 * The fixed command of an automation (docs/product/code.md#automations-that-run-a-command). It runs with no one at the
 * computer, so the user approves that exact command once, in a native dialog, when the automation is saved; what is kept
 * (trust.ts, in the app's own data) is a hash of the command, its folder and whether the sandbox was on. A run whose
 * hash isn't that one is refused: another command, a moved folder, or a sandbox turned off since then.
 */

import { createHash } from "node:crypto";

export interface AutomationCommand {
  automation: string;
  /** The project's id and folder; a run in a worktree is still the project's. */
  project: string;
  root: string;
  command: string;
}

export const MAX_AUTOMATION_COMMAND = 4000;

/** What the user sees is all there is: no control characters that a dialog would hide, one command text, not too long. */
export function commandProblem(command: unknown): string | null {
  if (typeof command !== "string" || !command.trim()) return "The command is empty.";
  if (command.length > MAX_AUTOMATION_COMMAND) return `The command is too long to approve (at most ${MAX_AUTOMATION_COMMAND} characters). Put it in a script file and run that.`;
  // eslint-disable-next-line no-control-regex -- what a dialog doesn't show, or shows in another order
  if (/[\x00-\x08\x0b-\x1f\x7f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/.test(command)) return "The command has invisible characters. Type it again.";
  return null;
}

export const approvalHash = (c: AutomationCommand, sandboxed: boolean): string =>
  createHash("sha256").update(JSON.stringify([c.automation, c.project, c.root, c.command, sandboxed])).digest("hex");

/** The approvals that let it run now: the same, or one given for running it without the sandbox when it is on now. */
export const enoughFor = (c: AutomationCommand, sandboxed: boolean): string[] => [approvalHash(c, sandboxed), ...(sandboxed ? [approvalHash(c, false)] : [])];
