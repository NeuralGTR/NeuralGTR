/**
 * The computer's check of a remote device's command (docs/product/remote.md#what-the-computer-checks). A command's
 * run context comes from the device, and the agent host trusts it (the window builds it from the main process's own
 * answers): its project (with the folder), whether the sandbox is on, the platform. From a remote device those are
 * taken from the computer instead, so a device can't name a folder that isn't a project, claim the sandbox is on to
 * skip the command approvals, or turn on computer access. Anything it can't match is refused.
 *
 * Sessions kept to this computer (`local`, docs/product/code.md#sessions-kept-to-this-computer) are out of every
 * paired device's reach, whatever its access: `keepLocal` refuses commands for them, and `RemoteSessions` leaves them out
 * of what a device is sent.
 */

import type { CodeProject } from "@/lib/desktop/desktop-bridge";

import { canShow, waitingCall } from "@/lib/agent/question";

import type { CodeSession, HostCommand, HostEvent, HostView, RunContext } from "@/lib/agent/protocol";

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

export const KEPT_LOCAL = "That session is kept to the computer it runs on.";

/** Refuses a command for a session kept to this computer, from a device of any access. */
export function keepLocal(cmd: HostCommand, isLocal: (id: string) => boolean): HostCommand {
  if ("id" in cmd && cmd.type.startsWith("session.") && isLocal(cmd.id)) throw new Error(KEPT_LOCAL);
  if (cmd.type === "session.set" && cmd.set.local !== undefined) throw new Error("Only the computer can change where a session shows.");
  if (cmd.type === "session.create" && cmd.session.local) return { ...cmd, session: { ...cmd.session, local: undefined } };
  return cmd;
}

export const NOT_SHOWN = "This page didn't show all of what that would do, so it can't allow it. Reload the page, or answer at the computer.";

/** Refuses a paired device's yes to a call that it didn't show whole, or that no device can: an older page shows less than today's. */
export function keepShown(cmd: HostCommand, view: Pick<HostView, "sessions" | "running">): HostCommand {
  if (cmd.type !== "session.answer" || (cmd.approval !== "once" && cmd.approval !== "always")) return cmd;
  // Also when nothing waits yet: the host gives a yes without its `ask` to whatever does by then.
  if (cmd.whole !== true || cmd.ask === undefined) throw new Error(NOT_SHOWN);
  const pending = view.running[cmd.id]?.pending;
  // Nothing waits any more, or something else does: the host drops the answer by its `ask`.
  if (!pending || cmd.ask !== pending.ask) return cmd;
  const call = waitingCall(view.sessions[cmd.id]?.items ?? [], pending);
  if (!call || !canShow(call)) throw new Error(NOT_SHOWN);
  return cmd;
}

/**
 * The command as the host should run it, or throws why it can't. Commands outside the device's access never get here.
 */
export function guardCommand(raw: HostCommand, facts: DesktopFacts, isLocal: (id: string) => boolean): HostCommand {
  const cmd = keepLocal(raw, isLocal);
  switch (cmd.type) {
    case "session.send":
    case "session.approve-plan":
    case "session.compact":
      return { ...cmd, ctx: context(cmd.ctx, facts) };
    case "session.rewind":
    case "session.redo":
      return { ...cmd, project: projectOf(cmd.project?.id, facts) };
    case "session.create": {
      projectOf(cmd.session.projectId, facts);
      if (cmd.session.workProjectId) projectOf(cmd.session.workProjectId, facts);
      // Computer access (files and commands outside the project) is only turned on at the computer, and so is a cloud
      // computer (it costs a run, and is started from the computer's own main process).
      return { ...cmd, session: { ...cmd.session, computer: false, cloud: undefined } };
    }
    case "session.set": {
      if (cmd.set.computer) throw new Error("Computer access can only be turned on at the computer.");
      return cmd;
    }
    default:
      return cmd;
  }
}

/**
 * Which sessions are kept to this computer, followed from the host's own events, and what a paired device is sent:
 * those sessions left out of its view, and their events too. A session that becomes local goes from the device's list
 * (as if deleted); one that stops being local comes back whole.
 */
export class RemoteSessions {
  readonly #local = new Set<string>();
  readonly #session: (id: string) => CodeSession | undefined;

  constructor(session: (id: string) => CodeSession | undefined) {
    this.#session = session;
  }

  isLocal = (id: string) => this.#local.has(id);

  /** Follows one of the host's events; call it before any device's `event` for the same one. */
  see(ev: HostEvent): void {
    const mark = (id: string, local: boolean | undefined) => (local ? this.#local.add(id) : this.#local.delete(id));
    if (ev.type === "sessions.loaded") for (const s of ev.sessions) mark(s.id, s.local);
    else if (ev.type === "session.put") mark(ev.session.id, ev.session.local);
    else if (ev.type === "session.changed" && "local" in ev.change) mark(ev.id, ev.change.local ?? undefined);
    else if (ev.type === "session.deleted") this.#local.delete(ev.id);
  }

  /** Starts from a snapshot (the host loaded before anything was followed). */
  seed(view: HostView): void {
    for (const s of Object.values(view.sessions)) if (s.local) this.#local.add(s.id);
  }

  view(v: HostView): HostView {
    const keep = <T>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).filter(([id]) => !this.#local.has(id)));
    return { ...v, sessions: keep(v.sessions), running: keep(v.running) };
  }

  event(ev: HostEvent): HostEvent | null {
    switch (ev.type) {
      case "sessions.loaded":
        return { ...ev, sessions: ev.sessions.filter((s) => !s.local) };
      case "session.put":
        return ev.session.local ? { type: "session.deleted", seq: ev.seq, id: ev.session.id } : ev;
      case "session.changed": {
        if ("local" in ev.change) {
          if (ev.change.local) return { type: "session.deleted", seq: ev.seq, id: ev.id };
          const s = this.#session(ev.id);
          return s && !s.local ? { type: "session.put", seq: ev.seq, session: s } : null;
        }
        return this.#local.has(ev.id) ? null : ev;
      }
      case "run.changed":
        return this.#local.has(ev.id) ? null : ev;
      default:
        return ev;
    }
  }
}
