/**
 * The desktop calls the agent host makes (`HostEnv.call`), for ngtr's folders. One folder is what `ngtr` itself runs
 * in; `ngtr acp` and `ngtr serve` work in several at once. Every call names its project by id and reaches only that
 * folder (src/code/local-calls.ts refuses any other), and MCP calls go to ngtr's own client (cli/mcp.ts).
 */

import { statSync } from "node:fs";
import path from "node:path";

import type { CodeProject } from "@/lib/desktop/desktop-bridge";

import { localCalls, localProject, type AskPlugin, type LocalProject } from "../src/code/local-calls.js";
import type { McpServer } from "../src/code/mcp.js";
import { ToolError } from "../src/code/rules.js";

import { mcpCalls } from "./mcp.js";

export type Call = <T>(channel: string, arg?: unknown) => Promise<T>;

export interface FolderOptions {
  stateDir: string;
  sandbox: boolean;
  /** False: no plugins at all (`--no-plugins`). */
  plugins: boolean;
  /** Who is asked about a plugin that isn't on yet; null when nobody is there. */
  askPlugin: () => AskPlugin | null;
  /** The same for a project's MCP servers. */
  askMcp: () => ((question: string) => Promise<boolean>) | null;
  /** More MCP servers for this folder (an editor's, over ACP), read each time the tools are listed. */
  extraMcp?: (project: string) => Record<string, McpServer>;
}

export interface FolderCalls {
  call: Call;
  close(): void;
}

type Args = Record<string, unknown>;

/** One folder's calls. */
export function folderCalls(project: LocalProject, o: FolderOptions): FolderCalls {
  const local = localCalls(project, o.stateDir, { askPlugin: o.askPlugin, plugins: o.plugins });
  const mcp = mcpCalls({ state: o.stateDir, root: project.root, sandbox: o.sandbox, ask: o.askMcp, extra: () => o.extraMcp?.(project.id) ?? {} });
  const running = new Map<string, AbortController>();
  const call = async (channel: string, arg?: unknown): Promise<unknown> => {
    const a = (arg ?? {}) as Args;
    if (channel === "code:mcp-tools") return mcp.tools();
    if (channel === "code:mcp-call") {
      const id = typeof a.callId === "string" ? a.callId : String(Math.random());
      const ctl = new AbortController();
      running.set(id, ctl);
      try {
        const session = typeof a.session === "string" && /^[\w-]{1,100}$/.test(a.session) ? a.session : undefined;
        return await mcp.call(String(a.name), (a.args && typeof a.args === "object" ? a.args : {}) as Args, ctl.signal, session);
      } finally {
        running.delete(id);
      }
    }
    if (channel === "code:mcp-skill") return mcp.skill(a.name, typeof a.file === "string" && a.file ? a.file : undefined, a.present !== false);
    if (channel === "code:custom") {
      const own = (await local(channel, arg)) as { skills: unknown[] };
      return { ...own, skills: [...own.skills, ...mcp.skills().map((s) => ({ ...s, source: "mcp" }))] };
    }
    if (channel === "code:abort") running.get(String(a.callId))?.abort();
    // The host names no project for these two: a call is stopped by its id, and the policy is this computer's.
    return local(channel, channel === "code:abort" || channel === "code:managed-policy" ? { ...a, project: project.id } : arg);
  };
  return { call: call as Call, close: () => mcp.close() };
}

export interface Folders {
  /** The project for a folder: absolute, there, and one ngtr may work in. Opening it again gives the same project. */
  open(dir: string): LocalProject;
  get(id: string): LocalProject | null;
  list(): LocalProject[];
  call: Call;
  close(): void;
}

/** Several folders at once. A call for a folder that wasn't opened is refused. */
export function openFolders(o: FolderOptions): Folders {
  const open = new Map<string, { project: LocalProject; calls: FolderCalls }>();
  const find = (id: unknown) => {
    const f = typeof id === "string" ? open.get(id) : undefined;
    if (!f) throw new ToolError("Not allowed.");
    return f;
  };
  return {
    open(dir) {
      if (!path.isAbsolute(dir)) throw new ToolError(`${dir} is not an absolute path.`);
      const project: LocalProject = { ...localProject(dir), ...(o.sandbox ? { sandbox: true } : {}) };
      const had = open.get(project.id);
      if (had) return had.project;
      if (!statSync(project.root, { throwIfNoEntry: false })?.isDirectory()) throw new ToolError(`${project.root} is not a folder.`);
      open.set(project.id, { project, calls: folderCalls(project, o) });
      return project;
    },
    get: (id) => open.get(id)?.project ?? null,
    list: () => [...open.values()].map((f) => f.project),
    call: (async (channel: string, arg?: unknown) => {
      if (channel === "code:abort") {
        await Promise.all([...open.values()].map((f) => f.calls.call(channel, arg)));
        return true;
      }
      if (channel === "code:managed-policy") {
        const [first] = open.values();
        if (first) return first.calls.call(channel);
      }
      return find((arg as Args | undefined)?.project).calls.call(channel, arg);
    }) as Call,
    close() {
      for (const f of open.values()) f.calls.close();
    },
  };
}

/** A folder as a turn names it (`RunContext.project`). */
export const asCodeProject = (p: LocalProject): CodeProject => ({ ...p, addedAt: 0 });
