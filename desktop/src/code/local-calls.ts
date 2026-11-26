/**
 * The desktop calls the agent host makes (`HostEnv.call`), answered in the same process for `ngtr`
 * (docs/product/desktop.md#ngtr), with the same tool code and sandbox as the app's main process (run-tool.ts,
 * tools.ts). It serves one project, the folder ngtr was started in, and a call naming any other project is refused.
 *
 * What only the app can ask about stays off here, failing closed: computer access (its question lives in the app's
 * native dialog), MCP servers and a project's own hooks (both need the app's per-file approval, trust.ts). Your own
 * hooks in ~/.neuralgtr/hooks.json do run.
 */

import os from "node:os";
import path from "node:path";

import { managedPolicy, policyPath } from "../managed-policy.js";
import { loadHooks, type Hook } from "./hooks.js";
import { ToolError, projectFolderAllowed } from "./rules.js";
import { isTool, runTool, turnEndHooks } from "./run-tool.js";
import { listCustom, nestedInstructions } from "./skills.js";
import { Snapshots } from "./snapshots.js";
import { backgroundEnded, projectInstructions, type Project } from "./tools.js";

export interface LocalProject extends Project {
  id: string;
  name: string;
}

type Args = Record<string, unknown>;

/** The project for a folder: its id is stable for the folder, so sessions saved by an earlier run find it again. */
export function localProject(dir: string, home = os.homedir()): LocalProject {
  const root = path.resolve(dir);
  if (!projectFolderAllowed(root, home)) throw new ToolError("Run ngtr in a project folder, not your whole home folder or a system folder.");
  return { id: `local:${root}`, name: path.basename(root), root, network: true };
}

/** `call` for createHost: `stateDir` keeps checkpoints (never inside the project). */
export function localCalls(p: LocalProject, stateDir: string): (channel: string, arg?: unknown) => Promise<unknown> {
  const snaps = new Snapshots(path.join(stateDir, "snapshots"));
  const running = new Map<string, AbortController>();
  const userHooks = async (on: unknown): Promise<Hook[]> => (on === false ? [] : (await loadHooks(null)).user);

  const channels: Record<string, (a: Args) => Promise<unknown>> = {
    // The team's managed policy applies to ngtr too (docs/product/desktop.md#managed-policy); runTool enforces it.
    "code:managed-policy": async () => ({ policy: managedPolicy(), path: policyPath() }),
    // Plugins need the app's approval dialog and store (docs/product/desktop.md#plugins): ngtr runs without them.
    "code:plugins": async () => ({ plugins: [] }),
    "code:tool": async (a) => {
      const name = String(a.name);
      if (!isTool(name)) throw new ToolError(`Unknown tool ${name}.`);
      const callId = typeof a.callId === "string" ? a.callId : String(Math.random());
      const ctl = new AbortController();
      running.set(callId, ctl);
      try {
        const args = (a.args && typeof a.args === "object" ? a.args : {}) as Args;
        return await runTool(p, await userHooks(a.hooks), name, args, ctl.signal, { format: a.format !== false, diagnostics: a.diagnostics !== false });
      } finally {
        running.delete(callId);
      }
    },
    "code:hooks-turn-end": async (a) => turnEndHooks(p, await userHooks(a.hooks), String(a.reply ?? "")),
    "code:mcp-tools": async () => ({ servers: [] }),
    "code:mcp-call": async () => {
      throw new ToolError("MCP servers run only in the NeuralGTR app.");
    },
    "computer:tool": async () => {
      throw new ToolError("ngtr has no computer access: it works inside the project folder only.");
    },
    "code:abort": async (a) => {
      running.get(String(a.callId))?.abort();
      return true;
    },
    "code:background-ended": async () => backgroundEnded(p),
    "code:checkpoint": async (a) => snaps.take(p.root, String(a.label ?? "checkpoint")),
    "code:restore": async (a) => snaps.restore(p.root, String(a.id)),
    "code:custom": async () => listCustom(p),
    "code:instructions": async () => projectInstructions(p),
    "code:nested-instructions": async (a) => nestedInstructions(p, String(a.path ?? "")),
  };

  return async (channel, arg) => {
    const fn = Object.hasOwn(channels, channel) ? channels[channel] : undefined;
    const a = (arg && typeof arg === "object" ? arg : {}) as Args;
    if (!fn || a.project !== p.id) throw new ToolError("Not allowed.");
    return fn(a);
  };
}
