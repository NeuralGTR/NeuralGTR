/**
 * The computer's check of a remote device's command (docs/product/remote.md#what-the-computer-checks). A command's
 * run context comes from the device, and the agent host trusts it (the window builds it from the main process's own
 * answers): its project (with the folder), whether the sandbox is on, the platform. From a remote device those are
 * taken from the computer instead, so a device can't name a folder that isn't a project, claim the sandbox is on to
 * skip the command approvals, or turn on computer access. Anything it can't match is refused.
 */

import type { CodeProject } from "@/lib/desktop/desktop-bridge";

import type { HostCommand, RunContext } from "@/lib/agent/protocol";

/** What the computer says now: its projects (code:projects) and whether it can sandbox (code:info). */
export interface DesktopFacts {
  projects: CodeProject[];
  sandbox: boolean;
  platform: string;
}

const NOT_A_PROJECT = "That project isn't on this computer any more.";

function projectOf(id: unknown, facts: DesktopFacts): CodeProject {
  const p = facts.projects.find((x) => x.id === id);
  if (!p) throw new Error(NOT_A_PROJECT);
  return p;
}

function context(ctx: RunContext, facts: DesktopFacts): RunContext {
  const project = projectOf(ctx?.project?.id, facts);
  // The window's own rule (components/code/code-workspace.tsx): sandboxed when the computer can and the project has it on.
  const rest: RunContext = { ...ctx };
  delete rest.extra;
  return { ...rest, project, sandbox: facts.sandbox && project.sandbox === true, platform: facts.platform };
}

/** The command as the host should run it, or throws why it can't. Commands outside the device's access never get here. */
export function guardCommand(cmd: HostCommand, facts: DesktopFacts): HostCommand {
  switch (cmd.type) {
    case "session.send":
    case "session.approve-plan":
      return { ...cmd, ctx: context(cmd.ctx, facts) };
    case "session.rewind":
      return { ...cmd, project: projectOf(cmd.project?.id, facts) };
    case "session.create": {
      projectOf(cmd.session.projectId, facts);
      if (cmd.session.workProjectId) projectOf(cmd.session.workProjectId, facts);
      // Computer access (files and commands outside the project) is only turned on at the computer.
      return { ...cmd, session: { ...cmd.session, computer: false } };
    }
    case "session.set": {
      if (cmd.set.computer) throw new Error("Computer access can only be turned on at the computer.");
      return cmd;
    }
    default:
      return cmd;
  }
}
