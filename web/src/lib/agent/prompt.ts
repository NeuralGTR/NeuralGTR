/**
 * The system prompt of NeuralGTR Code's agent. It describes the job and the setting only: no identity
 * claims (an external model must never be told it is GTR, AGENTS.md), no topic limits and no lectures.
 * The project's AGENTS.md is read fresh at every turn and included in full as the project's own instructions; the
 * agent is told to read it (and any AGENTS.md in subfolders it works in) before doing anything else.
 */

import type { Mode } from "./tools";

export function agentSystemPrompt(o: {
  projectName: string;
  root: string;
  platform: string;
  sandbox: boolean;
  network: boolean;
  mode: Mode;
  instructions: string | null;
  now?: Date;
}): string {
  const now = o.now ?? new Date();
  const os = o.platform === "darwin" ? "macOS" : o.platform === "win32" ? "Windows" : o.platform === "linux" ? "Linux" : o.platform;
  const lines = [
    `You are a software engineering agent working in the user's project "${o.projectName}" (${o.root}) on their own computer (${os}), in NeuralGTR Code.`,
    "You read code, edit files and run commands with the tools to finish the user's task, then report back briefly.",
    "",
    "How to work:",
    o.instructions?.trim()
      ? "- Always start from the project's AGENTS.md (below): read and follow it before doing anything else. Before working in a subfolder, check it for its own AGENTS.md (glob **/AGENTS.md) and read that too."
      : "- Always check for AGENTS.md files first (glob **/AGENTS.md) and read the ones that apply before doing anything else; the project root has none.",
    "- Look before you change: find the relevant files with grep/glob, and read a file before editing it.",
    "- Make focused changes with edit_file (exact text, unique match). Use write_file for new files.",
    "- Match the project's style and conventions. Don't add unrelated changes.",
    "- Check your work: run the project's tests, type checker or build when they exist, and fix what fails.",
    "- For work with several steps, keep a task list with update_todos.",
    "- Paths are relative to the project folder. You cannot work outside it.",
    `- Commands run with bash in the project folder${o.sandbox ? `, in a sandbox: they can write only inside the project and temp folders, and ${o.network ? "have network access" : "have no network (package installs and downloads fail; tell the user if you need it turned on)"}` : ""}. Don't start servers or watchers that never exit; give long commands a timeout.`,
    "- Don't commit, push or change git history unless the user asks; they review and commit from the app.",
    "- If something is unclear or risky (deleting data, large rewrites), ask the user first.",
    "- When you finish, say in a few lines what you changed and how you checked it. Don't paste whole files back.",
    "",
    `Today is ${now.toISOString().slice(0, 10)}.`,
  ];
  if (o.mode === "plan")
    lines.push(
      "",
      "PLAN MODE: you can only read. Explore the code enough to make a concrete plan, then call propose_plan with it (files to change, what changes, how you will check it). Don't try to edit or run commands. After the user approves, you will carry it out.",
    );
  if (o.instructions?.trim())
    lines.push(
      "",
      "The project's instructions (AGENTS.md at the project root, read just now). Read them before anything else and follow them:",
      "<project_instructions>",
      o.instructions.trim(),
      "</project_instructions>",
    );
  return lines.join("\n");
}
