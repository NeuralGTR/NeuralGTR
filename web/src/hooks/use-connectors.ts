"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { loadMcpServers, placeMcp, saveMcpServers, signInMcp, type McpServerView } from "@/lib/agent/sessions";
import type { ConnectorPlace } from "@/lib/connectors/account";
import { IDLE, keepInput, transition, withTarget, type ConnectEffect, type ConnectEvent, type ConnectState, type Target } from "@/lib/connectors/connect-machine";
import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { forgetMcpTools } from "@/lib/tools/mcp-tools";

const cleanError = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Tool)?Error: /, "");

/** Your MCP servers as Settings → Connectors has them, in NeuralGTR Desktop. Nothing is read before the first `load`. */
export interface Connectors {
  /** null until they were read. */
  servers: McpServerView[] | null;
  loadError: string | null;
  state: ConnectState;
  /** The one whose place is being changed. */
  placing: string | null;
  placeError: string | null;
}

const NOTHING_YET: Connectors = { servers: null, loadError: null, state: IDLE, placing: null, placeError: null };

/** `connected` runs once one was saved: connecting is asking to use it. */
export function useConnectors(connected: () => void) {
  const [view, setView] = useState(NOTHING_YET);
  const now = useRef(view);
  const target = useRef<Target | null>(null);
  const onConnected = useRef(connected);
  useEffect(() => {
    onConnected.current = connected;
  }, [connected]);

  const [actions] = useState(() => {
    const change = (to: Partial<Connectors>) => setView((now.current = { ...now.current, ...to }));
    const load = async () => {
      try {
        const l = await loadMcpServers();
        change({ servers: l.user, loadError: l.userError });
      } catch (e) {
        change({ servers: [], loadError: cleanError(e) });
      }
    };
    // The driver (web/AGENTS.md#lifecycles-are-state-machines): events go through the pure transition, effects run here.
    const dispatch = (event: ConnectEvent) => {
      const r = transition(now.current.state, event);
      change({ state: r.state });
      for (const effect of r.effects) void run(effect, r.state.attempt);
    };
    const run = async (effect: ConnectEffect, attempt: number) => {
      const saved = now.current.servers ?? [];
      try {
        if (effect.type === "save") {
          const { servers, signIn } = withTarget(saved, target.current!);
          await saveMcpServers(servers);
          forgetMcpTools();
          await load();
          onConnected.current();
          dispatch({ type: "saved", attempt, signIn });
        } else if (effect.type === "signIn") {
          await signInMcp(effect.name);
          await load();
          dispatch({ type: "done", attempt });
        } else {
          // Forget the sign-in first, so a later connector at the same address starts signed out.
          if (saved.find((s) => s.name === effect.name)?.signedIn) await signInMcp(effect.name, undefined, true).catch(() => undefined);
          await saveMcpServers(saved.filter((s) => s.name !== effect.name).map(keepInput));
          forgetMcpTools();
          await load();
          dispatch({ type: "done", attempt });
        }
      } catch (e) {
        await load();
        dispatch({ type: "failed", attempt, error: cleanError(e) });
      }
    };
    return {
      load,
      connect(to: Target, name: string) {
        // The list is saved whole: one that wasn't read yet, or is being changed, would lose servers.
        if (!now.current.servers || now.current.state.status === "working") return;
        target.current = to;
        dispatch({ type: "connect", name });
      },
      remove: (name: string) => {
        if (now.current.servers) dispatch({ type: "remove", name });
      },
      dismiss: () => dispatch({ type: "dismiss" }),
      async place(name: string, to: ConnectorPlace) {
        change({ placing: name, placeError: null });
        try {
          await placeMcp(name, to);
        } catch (e) {
          change({ placeError: cleanError(e) });
        }
        await load();
        change({ placing: null });
      },
      /** Rejects with the words to show. */
      async signIn(name: string, out: boolean) {
        try {
          await signInMcp(name, undefined, out);
        } catch (e) {
          throw new Error(cleanError(e));
        }
        await load();
      },
    };
  });
  return { ...view, ...actions };
}

/** Whether servers may show pages of their own (docs/product/code.md#mcp-apps); one switch for chats and Code. */
export function useMcpApps() {
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const call = useCallback(
    (arg: { on?: boolean }) =>
      desktopCall<{ on: boolean }>("code:mcp-apps", arg).then(
        (r) => {
          setOn(r.on);
          setError(null);
          // Changing it closed the servers: chats list their tools again on the next message.
          if (arg.on !== undefined) forgetMcpTools();
        },
        (e: unknown) => setError(cleanError(e)),
      ),
    [],
  );
  return { on, error, load: useCallback(() => call({}), [call]), change: useCallback((v: boolean) => call({ on: v }), [call]) };
}
