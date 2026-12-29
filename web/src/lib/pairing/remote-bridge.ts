/**
 * The Code bridge for a paired computer (docs/product/remote.md): the calls the Code workspace makes
 * (lib/desktop/desktop-bridge.ts `codeCall`) go to that computer's agent host over the encrypted channel, which
 * answers only what the device's access allows. Calls that only matter in the desktop app's own window (its settings
 * and providers, which the computer keeps) are answered here and do nothing.
 */

import type { AgentClient } from "@/lib/agent/sdk";
import type { Bridge } from "@/lib/desktop/desktop-bridge";

/** Window-only calls: the computer keeps its own settings, rules and connections. */
const LOCAL_ONLY = new Set(["agent:config", "agent:providers"]);

export function remoteBridge(client: Pick<AgentClient, "call" | "command" | "view">, platform: string): Bridge {
  const result = async (work: () => Promise<unknown>) => {
    try {
      return { ok: true as const, value: await work() };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  };
  return {
    platform,
    call: (channel, arg) => {
      if (LOCAL_ONLY.has(channel)) return Promise.resolve({ ok: true, value: true });
      if (channel === "agent:snapshot") return result(async () => client.view());
      if (channel === "agent:command") return result(() => client.command(arg as Parameters<AgentClient["command"]>[0]));
      return result(() => client.call(channel, arg));
    },
    // Events come through the client's view (lib/agent/sessions.ts attachRemoteHost), not as desktop events.
    on: () => () => {},
  };
}
