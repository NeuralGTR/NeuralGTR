"use client";

/**
 * The page's side of a project on another computer (docs/product/remote.md#projects-over-ssh-and-in-wsl): the main
 * process holds the connection (desktop/src/code/elsewhere-ipc.ts), and once it is up, Code's calls and sessions go to that
 * computer's agent, as with a paired one (`setRemoteBridge`, `attachRemoteHost`), until the person comes back.
 */

import { useSyncExternalStore } from "react";

import { PROTOCOL } from "@/lib/agent/protocol";
import { createClient, type AgentClient, type Transport } from "@/lib/agent/sdk";
import { attachRemoteHost } from "@/lib/agent/sessions";
import type { ServerMessage } from "@/lib/agent/wire";
import { desktopCall, onDesktopEvent, setRemoteBridge } from "@/lib/desktop/desktop-bridge";
import { remoteBridge } from "@/lib/pairing/remote-bridge";

import type { LinkState } from "./machine";
import { targetId, type Target } from "./target";

export interface Elsewhere {
  target: Target | null;
  link: LinkState | null;
  /** Code works on that computer now. */
  on: boolean;
  /** Changes when the Code workspace has to be made anew: another computer, or another folder opened there. */
  view: number;
  dialog: boolean;
}

let now: Elsewhere = { target: null, link: null, on: false, view: 0, dialog: false };
const listeners = new Set<() => void>();
const set = (next: Partial<Elsewhere>) => {
  now = { ...now, ...next };
  listeners.forEach((fn) => fn());
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const NONE = now;
export const useElsewhere = (): Elsewhere => useSyncExternalStore(subscribe, () => now, () => NONE);

/** Ends this page's part of the connection it stands for. */
let leave: (() => void) | null = null;
const LOST = "The connection to the other computer was lost.";

function begin(target: Target): () => void {
  let live = true;
  let detach: (() => void) | null = null;
  let instance: string | null = null;
  let deliver: ((m: ServerMessage) => void) | null = null;
  let gone: ((reason: string) => void) | null = null;
  const client: AgentClient = createClient({
    send: () => {
      throw new Error(LOST);
    },
    onMessage: () => () => {},
  });

  /** Every connection is a stream of its own. A host that started again is asked for everything, not what was missed. */
  const transport = (fresh: boolean): Transport => ({
    send: (m) => void desktopCall("elsewhere:send", { message: m.t === "subscribe" && fresh ? { ...m, since: 0 } : m }).catch(() => undefined),
    onMessage: (fn) => {
      deliver = fn;
      return () => {
        if (deliver === fn) deliver = null;
      };
    },
    onClose: (fn) => void (gone = fn),
  });
  const attach = async () => {
    const { platform } = await client.call<{ platform: string }>("code:info");
    if (!live || detach) return;
    setRemoteBridge(remoteBridge(client, platform));
    const off = attachRemoteHost(client);
    detach = () => {
      off();
      setRemoteBridge(null);
    };
    set({ on: true, view: now.view + 1 });
  };

  const offState = onDesktopEvent("elsewhere:state", (raw) => {
    const { target: of, state } = raw as { target: Target; state: LinkState };
    if (!live || targetId(of) !== targetId(target)) return;
    if (state.status !== "live") {
      gone?.(LOST);
      gone = null;
    }
    // It can't come back by itself: this computer's own Code again, with the reason in the dialog.
    if (state.status === "failed" && detach) {
      detach();
      detach = null;
      set({ on: false, view: now.view + 1, dialog: true });
    }
    set({ link: state });
  });
  const offMessage = onDesktopEvent("elsewhere:message", (raw) => {
    if (!live) return;
    const m = raw as ServerMessage & { instance?: unknown };
    if (m.t !== "hello") return deliver?.(m);
    if (m.protocol !== PROTOCOL) return;
    const id = typeof m.instance === "string" ? m.instance : null;
    const fresh = instance !== null && id !== instance;
    instance = id;
    // A drop on the way: the next connection does this again.
    void client.connect(transport(fresh)).then(attach).catch(() => undefined);
  });
  return () => {
    live = false;
    offState();
    offMessage();
    gone?.(LOST);
    detach?.();
  };
}

export async function connectTo(target: Target): Promise<void> {
  leave?.();
  set({ target, link: { status: "idle", attempt: 0 }, on: false, view: now.on ? now.view + 1 : now.view });
  const mine = begin(target);
  leave = mine;
  try {
    await desktopCall("elsewhere:connect", { target });
  } catch (e) {
    if (leave !== mine) return;
    set({ link: { status: "failed", attempt: 0, trouble: "other", detail: e instanceof Error ? e.message : String(e) } });
  }
}

/** Back to this computer (`dialog`: to choose another one). The agent on the other one finishes what it is doing. */
export function comeBack(dialog = false): void {
  leave?.();
  leave = null;
  set({ target: null, link: null, on: false, view: now.on ? now.view + 1 : now.view, dialog });
  void desktopCall("elsewhere:close").catch(() => undefined);
}

export const showElsewhere = (dialog: boolean): void => set({ dialog });
/** The projects there changed: the workspace reads them again. */
export const projectsChanged = (): void => set({ view: now.view + 1 });
