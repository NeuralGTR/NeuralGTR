/**
 * What a client with full access gets of a host (docs/product/remote.md#what-the-computer-checks), for `serveHost`:
 * the commands and calls of `full`, each re-checked against the computer's own projects, and only the sessions of
 * those projects, never the ones kept to the computer. `ngtr serve` serves every client this way.
 */

import type { AgentHost } from "@/lib/agent/host";
import type { HostCommand, HostEvent, HostView } from "@/lib/agent/protocol";
import type { ServeOptions } from "@/lib/agent/wire";
import type { CodeProject } from "@/lib/desktop/desktop-bridge";

import { commandsFor, remoteCallAllowed } from "./pairing";
import { guardCommand, RemoteSessions, type DesktopFacts } from "./remote-guard";

export function fullAccess(host: AgentHost, remote: (channel: string, arg?: unknown) => Promise<unknown>, projectOpen: (id: string) => boolean): ServeOptions {
  const session = (id: string) => host.snapshot().sessions[id];
  const kept = new RemoteSessions(session);
  kept.seed(host.snapshot());
  host.subscribe((ev) => kept.see(ev));
  const open = (id: string) => {
    const s = session(id);
    return !!s && projectOpen(s.projectId);
  };
  const facts = async (): Promise<DesktopFacts> => {
    const [projects, info] = await Promise.all([remote("code:projects") as Promise<CodeProject[]>, remote("code:info") as Promise<{ sandbox: boolean; platform: string }>]);
    return { projects, sandbox: info.sandbox, platform: info.platform };
  };
  const view = (v: HostView): HostView => {
    const w = kept.view(v);
    const mine = <T>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).filter(([id]) => !!v.sessions[id] && projectOpen(v.sessions[id].projectId)));
    return { ...w, sessions: mine(w.sessions), running: mine(w.running), automations: [] };
  };
  const event = (raw: HostEvent): HostEvent | null => {
    const ev = kept.event(raw);
    switch (ev?.type) {
      case "sessions.loaded":
        return { ...ev, sessions: ev.sessions.filter((s) => projectOpen(s.projectId)) };
      case "session.put":
        return projectOpen(ev.session.projectId) ? ev : null;
      case "session.changed":
      case "run.changed":
        return open(ev.id) ? ev : null;
      // Automations run unattended and are the computer's own business.
      case "automations.changed":
        return null;
      default:
        return ev ?? null;
    }
  };
  return {
    allow: commandsFor("full"),
    shown: { view, event },
    guard: async (cmd: HostCommand) => {
      if (cmd.type !== "session.create" && "id" in cmd && typeof cmd.id === "string" && !open(cmd.id)) throw new Error("There is no such session here.");
      return guardCommand(cmd, await facts(), kept.isLocal);
    },
    call: async (channel, arg) => {
      if (!remoteCallAllowed(channel, arg)) throw new Error("This client can't do that.");
      return remote(channel, arg);
    },
  };
}
