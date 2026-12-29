"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import { desktopBridge } from "@/lib/desktop/desktop-bridge";
import type { AnywhereComputer } from "@/lib/models/anywhere";
import { onReach, reachOf, refreshComputer, type Reach } from "@/lib/pairing/anywhere-client";
import { runJoin, sharingComputers } from "@/lib/pairing/anywhere-connect";
import { idleJoin, transition, type JoinEffect, type JoinEvent, type JoinState, type JoinTarget } from "@/lib/pairing/anywhere-join-machine";
import { keptComputers, onComputers } from "@/lib/pairing/anywhere-store";
import type { ListedComputer } from "@/lib/pairing/computers";

/** The computers this browser is connected to (docs/product/local-anywhere.md), and whether each answered lately. */
export function useComputers(): { computers: AnywhereComputer[]; reach: Record<string, Reach> } {
  const [computers, setComputers] = useState<(AnywhereComputer & { account?: string })[]>([]);
  const [reach, setReach] = useState<Record<string, Reach>>({});
  useEffect(() => {
    let live = true;
    const read = () =>
      void keptComputers().then((list) => {
        if (!live) return;
        setComputers(list);
        setReach(Object.fromEntries(list.map((c) => [c.id, reachOf(c.id)])));
      });
    read();
    const offs = [onComputers(read), onReach(read)];
    // The page showing them asks each for its models again, which also says whether it's on.
    void keptComputers().then((list) => live && list.forEach((c) => void refreshComputer(c.id).catch(() => undefined)));
    return () => {
      live = false;
      offs.forEach((off) => off());
    };
  }, []);
  return { computers, reach };
}

type Machine = { state: JoinState; effects: JoinEffect[] };
const reduce = (m: Machine, ev: JoinEvent): Machine => {
  const r = transition(m.state, ev);
  return r.state === m.state ? m : r;
};

/** Connects this browser to a computer (lib/pairing/anywhere-join-machine.ts). */
export function useAnywhereJoin(): { state: JoinState; join: (t: JoinTarget) => void } {
  const [m, dispatch] = useReducer(reduce, { state: idleJoin, effects: [] });
  const done = useRef(new Set<JoinEffect>());
  useEffect(() => {
    for (const e of m.effects) {
      if (done.current.has(e)) continue;
      done.current.add(e);
      runJoin(e, dispatch);
    }
  }, [m.effects]);
  return { state: m.state, join: useCallback((target) => dispatch({ type: "join", target }), []) };
}

export type AccountComputers = { status: "loading" } | { status: "ready"; computers: ListedComputer[] };

/**
 * The account's other computers with Local Anywhere on (none when signed out), and whether this site runs the relay.
 * In the desktop app the relay is the account service's (the main process forwards to it), and the app's own computer
 * is left out of the list.
 */
export function useSharingComputers(): { list: AccountComputers; relay: boolean } {
  const [list, setList] = useState<AccountComputers>({ status: "loading" });
  const [relay, setRelay] = useState(true);
  useEffect(() => {
    let live = true;
    if (!desktopBridge()) {
      void fetch("/api/remote", { cache: "no-store", signal: AbortSignal.timeout(15_000) })
        .then((r) => (r.ok ? r.json() : null), () => null)
        .then((v: { on?: boolean } | null) => live && v && setRelay(v.on === true));
    }
    void sharingComputers().then((computers) => live && setList({ status: "ready", computers }));
    return () => {
      live = false;
    };
  }, []);
  return { list, relay };
}
