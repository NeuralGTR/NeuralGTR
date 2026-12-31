/**
 * The desktop calls the agent host makes (`HostEnv.call`), answered in the same process for `ngtr`
 * (docs/product/code.md#ngtr), with the same tool code and sandbox as the app's main process (run-tool.ts,
 * tools.ts). It serves one project, the folder ngtr was started in, and a call naming any other project is refused.
 *
 * What only the app can ask about stays off here, failing closed: computer access (its question lives in the app's
 * native dialog), MCP servers and a project's own hooks (both need the app's per-file approval, trust.ts). Your own
 * hooks in ~/.neuralgtr/hooks.json do run. Plugins (docs/product/code.md#plugins) run once you approve them in the
 * terminal (`askPlugin`); the approvals are ngtr's own, kept in its state folder, never in the project.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import type { PluginSource } from "@/lib/agent/plugins";

import { managedPolicy, policyPath } from "../managed-policy.js";
import { loadHooks, type Hook } from "./hooks.js";
import { ToolError, projectFolderAllowed } from "./rules.js";
import { keepClonesIn, referencesForPrompt } from "./references.js";
import { isTool, runTool, turnEndHooks } from "./run-tool.js";
import { loadPlugins, pluginAdds, pluginCommand, pluginCommands, pluginSummary, type Plugin } from "./plugins.js";
import { projectFiles } from "./project-files.js";
import { projectMap } from "./project-map.js";
import { commandBlock, commandText, getSkill, listAgents, listCustom, nestedInstructions, runCommandFile } from "./skills.js";
import { Secrets } from "./secrets.js";
import { Snapshots } from "./snapshots.js";
import { backgroundEnded, gitCommit, projectChecks, projectInstructions, projectRoots, type Project } from "./tools.js";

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

/** What the terminal asks you before a plugin runs: true turns it on (and keeps that until its files change). */
export type AskPlugin = (q: { name: string; scope: Plugin["scope"]; summary: string; dir: string }) => Promise<boolean>;

/** A plugin as ngtr lists it (`ngtr plugins`, `/plugins`) and as the agent host gets it (`code:plugins`). */
export interface LocalPlugin {
  id: string;
  scope: Plugin["scope"];
  name: string;
  version?: string;
  description?: string;
  dir: string;
  approved: boolean;
  error?: string;
  hooks?: string | null;
  /** The hook points its hooks file defines. */
  points: string[];
  /** Its commands, as typed after `/`. */
  commands: string[];
  source?: PluginSource;
}

/**
 * ngtr's plugin approvals, in `<state>/plugins.json`: the hash of each approved plugin's files under its key (yours once
 * for every folder, a project's per folder), so any change to them asks again. "Don't run" lasts for this run.
 */
export function pluginApprovals(stateDir: string, root: string, home = os.homedir()) {
  const file = path.join(stateDir, "plugins.json");
  const read = (): Record<string, string> => {
    try {
      const v: unknown = JSON.parse(readFileSync(file, "utf8"));
      return v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string")) : {};
    } catch {
      return {};
    }
  };
  const save = (all: Record<string, string>) => {
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify(all, null, 2), { mode: 0o600 });
  };
  const key = (pl: Plugin) => (pl.scope === "user" ? `user/${pl.id}` : `${root}/${pl.id}`);
  const declined = new Set<string>();
  const asking = new Map<string, Promise<boolean>>();
  return {
    async list(ask: AskPlugin | null): Promise<LocalPlugin[]> {
      const out: LocalPlugin[] = [];
      for (const pl of await loadPlugins(root, home)) {
        const k = key(pl);
        let approved = !pl.error && read()[k] === pl.hash;
        if (!approved && ask && pl.manifest && !pl.error && !declined.has(`${k}:${pl.hash}`)) {
          let q = asking.get(k);
          if (!q) {
            q = ask({ name: pl.manifest.name, scope: pl.scope, summary: pluginSummary(pl), dir: pl.dir }).then((yes) => {
              if (yes) save({ ...read(), [k]: pl.hash });
              else declined.add(`${k}:${pl.hash}`);
              return yes;
            });
            asking.set(k, q.finally(() => asking.delete(k)));
          }
          approved = await q;
        }
        const m = pl.manifest;
        out.push({
          id: pl.id,
          scope: pl.scope,
          name: m?.name ?? path.basename(pl.dir),
          version: m?.version,
          description: m?.description,
          dir: pl.dir,
          approved,
          error: pl.error,
          points: pluginAdds(pl).hooks,
          commands: pluginAdds(pl).commands,
          source: pl.source,
          ...(approved && m ? { hooks: pl.hooks } : {}),
        });
      }
      return out;
    },
    /** The plugins that are on here. */
    async on(): Promise<Plugin[]> {
      const all = read();
      return (await loadPlugins(root, home)).filter((pl) => pl.manifest && !pl.error && all[key(pl)] === pl.hash);
    },
    /** Records the yes given while installing or updating one of yours (plugin-install.ts). */
    trust: (id: string, hash: string) => save({ ...read(), [id]: hash }),
    /** Turns a plugin off again: it asks next time. False when there is no such plugin. */
    async forget(id: string): Promise<boolean> {
      const pl = (await loadPlugins(root, home)).find((x) => x.id === id || x.manifest?.name === id || path.basename(x.dir) === id);
      if (!pl) return false;
      const all = read();
      delete all[key(pl)];
      save(all);
      return true;
    },
  };
}

/**
 * `call` for createHost: `stateDir` keeps checkpoints, plugin approvals and references' clones (never inside the project). `askPlugin` is
 * read at each turn (the terminal's interface sets it); without it, only plugins approved before run.
 */
export function localCalls(p: LocalProject, stateDir: string, o: { askPlugin?: () => AskPlugin | null; plugins?: boolean; home?: string } = {}): (channel: string, arg?: unknown) => Promise<unknown> {
  const snaps = new Snapshots(path.join(stateDir, "snapshots"));
  // Never the app's folder: one that isn't there yet is the app's to make (docs/product/desktop-core.md#its-name).
  keepClonesIn(path.join(stateDir, "references"));
  const approvals = pluginApprovals(stateDir, p.root, o.home);
  const running = new Map<string, AbortController>();
  const secrets = new Secrets();
  const userHooks = async (on: unknown): Promise<Hook[]> => (on === false ? [] : (await loadHooks(null)).user);

  const channels: Record<string, (a: Args) => Promise<unknown>> = {
    // The team's managed policy applies to ngtr too (docs/product/code.md#managed-policy); runTool enforces it.
    "code:managed-policy": async () => ({ policy: managedPolicy(), path: policyPath() }),
    // Approved plugins (docs/product/code.md#plugins); with `ask`, new ones are asked about in the terminal.
    "code:plugins": async (a) => ({ plugins: o.plugins === false ? [] : await approvals.list(a.ask === true ? (o.askPlugin?.() ?? null) : null) }),
    "code:command": async (a) => commandText(p, String(a.name ?? ""), o.home),
    // A project's command with !`…` blocks needs the desktop app's approval (trust.ts), which ngtr can't give: refused.
    "code:command-run": async (a) => {
      const name = String(a.name ?? "");
      if (name.includes(":")) {
        const found = o.plugins === false ? null : pluginCommand(await approvals.on(), name, String(a.args ?? "").slice(0, 10_000));
        if (!found) throw new ToolError(`No command /${name}.`);
        return found;
      }
      return runCommandFile(p, name, String(a.args ?? "").slice(0, 10_000), { approve: async () => false, run: (command) => commandBlock(p, command), home: o.home });
    },
    "code:tool": async (a) => {
      const name = String(a.name);
      if (!isTool(name)) throw new ToolError(`Unknown tool ${name}.`);
      const callId = typeof a.callId === "string" ? a.callId : String(Math.random());
      const ctl = new AbortController();
      running.set(callId, ctl);
      try {
        const args = (a.args && typeof a.args === "object" ? a.args : {}) as Args;
        return await runTool({ ...p, secrets: secrets.env(a.session), unattended: a.unattended === true }, await userHooks(a.hooks), name, args, ctl.signal, { format: a.format !== false, diagnostics: a.diagnostics !== false });
      } finally {
        running.delete(callId);
      }
    },
    // Secrets for a session's commands (secrets.ts): the terminal offers what you typed, the agent host takes it.
    "code:secret-offer": async (a) => secrets.offer(String(a.session ?? ""), String(a.callId ?? ""), a.name, a.value),
    "code:secret-take": async (a) => secrets.take(String(a.session ?? ""), String(a.callId ?? ""), a.name),
    "code:secret-forget": async (a) => secrets.forget(String(a.session ?? "")),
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
    // What a paired device's or a served browser's Code view asks for beside the agent (lib/pairing/pairing.ts REMOTE_CALLS).
    "code:files": async () => projectFiles(p),
    "code:diff-since": async (a) => snaps.diffSinceAll(projectRoots(p), String(a.id)),
    "code:commit": async (a) => gitCommit(p, String(a.message ?? "")),
    "code:skill-get": async (a) => getSkill(p, String(a.name ?? ""), o.home),
    "code:custom": async () => {
      const own = await listCustom(p);
      return { ...own, commands: [...own.commands, ...(o.plugins === false ? [] : pluginCommands(await approvals.on()))] };
    },
    "code:agents": async () => listAgents(p, o.home),
    "code:instructions": async () => projectInstructions(p),
    "code:project-map": async (a) => projectMap({ ...p, unattended: a.unattended === true }),
    "code:project-checks": async () => projectChecks(p),
    // Yours only: a project's references.json needs the app's approval dialog (docs/product/code.md#references).
    "code:references": async () => referencesForPrompt({ root: p.root }),
    "code:nested-instructions": async (a) => nestedInstructions(p, String(a.path ?? "")),
  };

  return async (channel, arg) => {
    const fn = Object.hasOwn(channels, channel) ? channels[channel] : undefined;
    const a = (arg && typeof arg === "object" ? arg : {}) as Args;
    if (!fn || a.project !== p.id) throw new ToolError("Not allowed.");
    try {
      return secrets.clean(await fn(a));
    } catch (e) {
      throw e instanceof Error ? new ToolError(secrets.clean(e.message)) : e;
    }
  };
}
