/**
 * Code on another computer in the native app (docs/product/remote.md#projects-over-ssh-and-in-wsl): what the page does in
 * the Electron app (web/src/lib/elsewhere/link.ts). The connection is the main process's (src/code/elsewhere-ipc.ts);
 * once it is up, the window's view, its commands and Code's calls go to that computer's agent, until the person comes
 * back. The window is told to read everything again whenever that changes, and what the connection is doing (`app:elsewhere`).
 *
 * A call goes there only when it is one that computer answers (`REMOTE_CALLS`). Any other that names a project is
 * refused: the project is there, and one with the same id here is another folder.
 */

import { PROTOCOL, type HostCommand, type HostEvent, type HostView } from "@/lib/agent/protocol";
import type { ClientMessage, ServerMessage } from "@/lib/agent/wire";
import type { LinkState } from "@/lib/elsewhere/machine";
import { cleanTarget, targetId, targetName, type Target } from "@/lib/elsewhere/target";
import { REMOTE_CALLS } from "@/lib/pairing/pairing";

import { invoke } from "./system.js";

/** What the window is told. */
export interface Place {
  target: Target | null;
  name: string;
  link: LinkState | null;
  /** Code works on that computer now. */
  on: boolean;
}

type Said = ClientMessage extends infer M ? (M extends { id: number } ? Omit<M, "id"> : never) : never;

const LOST = "The connection to the other computer was lost.";
/** Calls of the host's own that ask with `inPlace`, so they work for a project there. */
const EITHER = new Set(["app:commands", "app:command", "app:agents", "app:skills", "app:skill", "app:session-save", "app:session-open"]);
/** Those of this computer's own settings too, when no project is named. */
const OWN_TOO = new Set(["code:custom", "code:agents", "code:skill-get"]);
/** They make or choose a project here, and it wouldn't be seen. */
const HERE_ONLY = new Set(["code:add-project", "code:new-scratch", "code:pick-folder", "code:stage-dropped"]);

const named = (arg: unknown): boolean => {
  const p = (arg as { project?: unknown } | null | undefined)?.project;
  return p !== undefined && p !== null && p !== "";
};

/** Asks the other computer while Code works there. */
let there: ((m: Said) => Promise<unknown>) | null = null;

/** A call of the main process's, answered where Code works now. */
export async function inPlace(channel: string, arg: unknown): Promise<unknown> {
  if (!there) return invoke(channel, arg);
  if (channel === "agent:snapshot") return view(there);
  if (channel === "agent:command") return there({ t: "command", cmd: arg as HostCommand });
  // Which folders are open there is the connection's to keep: a paired device may not change it, so it is no REMOTE_CALLS.
  if (channel === "code:remove-project") return invoke("elsewhere:close-folder", arg);
  if (REMOTE_CALLS.has(channel) && (named(arg) || !OWN_TOO.has(channel))) return there({ t: "call", channel, arg });
  if (named(arg) || HERE_ONLY.has(channel)) throw new Error("That only works for projects on this computer.");
  return invoke(channel, arg);
}

/** Whether a call of the window's is the other computer's to answer, or no one's, and not this one's. */
export const goesThere = (channel: string, arg: unknown): boolean => !!there && !EITHER.has(channel) && ((REMOTE_CALLS.has(channel) && (named(arg) || !OWN_TOO.has(channel))) || named(arg) || HERE_ONLY.has(channel));

const view = async (ask: NonNullable<typeof there>): Promise<HostView> => ((await ask({ t: "subscribe", since: 0 })) as { snapshot: HostView }).snapshot;

export function openElsewhere(o: {
  notice: (channel: string, data: unknown) => void;
  /** An event of the sessions there. */
  event: (ev: HostEvent) => void;
  /** Code works somewhere else now, or the agent there was reached anew. */
  restarted: () => void;
}) {
  let place: Place = { target: null, name: "", link: null, on: false };
  let lastId = 0;
  const waiting = new Map<number, { done: (v: unknown) => void; fail: (e: Error) => void }>();
  const tell = (next: Partial<Place>) => {
    place = { ...place, ...next };
    o.notice("app:elsewhere", place);
  };
  const drop = () => {
    for (const w of waiting.values()) w.fail(new Error(LOST));
    waiting.clear();
  };
  const ask = (m: Said) =>
    new Promise<unknown>((done, fail) => {
      if (place.link?.status !== "live") return fail(new Error(LOST));
      const id = ++lastId;
      waiting.set(id, { done, fail });
      invoke("elsewhere:send", { message: { ...m, id } }).catch((e: unknown) => {
        waiting.delete(id);
        fail(e instanceof Error ? e : new Error(LOST));
      });
    });
  /** Off that computer, whose agent finishes what it is doing. */
  const leave = (next: Partial<Place>) => {
    const was = place.on;
    there = null;
    drop();
    tell({ ...next, on: false });
    if (was) o.restarted();
  };

  const calls: Record<string, (a: Record<string, unknown>) => unknown> = {
    /** Where Code works, for a window that just opened. */
    "app:elsewhere": () => place,
    "elsewhere:connect": async (a) => {
      const target = cleanTarget(a.target);
      if (!target) throw new Error("That isn't a computer NeuralGTR can connect to.");
      leave({ target, name: targetName(target), link: { status: "idle", attempt: 0 } });
      try {
        await invoke("elsewhere:connect", { target });
      } catch (e) {
        if (place.target !== target) return;
        tell({ link: { status: "failed", attempt: 0, trouble: "other", detail: e instanceof Error ? e.message : String(e) } });
      }
    },
    "elsewhere:close": async () => {
      leave({ target: null, name: "", link: null });
      await invoke("elsewhere:close", {});
    },
    // The window's messages have their own way there; this one would be a second one.
    "elsewhere:send": () => {
      throw new Error("This app can't do that.");
    },
  };

  return {
    calls,
    on: () => place.on,
    /** What the main process told the page. Whether it was about this. */
    told(channel: string, data: unknown): boolean {
      if (channel === "elsewhere:state") {
        const { target, state } = data as { target: Target; state: LinkState };
        if (!place.target || targetId(target) !== targetId(place.target)) return true;
        if (state.status !== "live") drop();
        // It can't come back by itself: this computer's own Code again, with the reason.
        if (state.status === "failed") leave({ link: state });
        else tell({ link: state });
        return true;
      }
      if (channel !== "elsewhere:message") return false;
      const m = data as ServerMessage;
      if (!place.target) return true;
      if (m.t === "hello") {
        if (m.protocol !== PROTOCOL || place.link?.status !== "live") return true;
        there = ask;
        tell({ on: true });
        o.restarted();
      } else if (m.t === "event") {
        if (place.on) o.event(m.ev);
      } else if (m.t === "reply") {
        const w = waiting.get(m.id);
        waiting.delete(m.id);
        if (m.ok) w?.done(m.value);
        else w?.fail(new Error(m.error));
      }
      return true;
    },
  };
}
