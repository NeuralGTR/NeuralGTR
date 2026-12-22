/**
 * MCP servers in `ngtr` (docs/product/code.md#mcp-servers-in-ngtr): the agent host's `code:mcp-tools` and
 * `code:mcp-call` answered in ngtr's own process, with the app's MCP client (src/code/mcp.ts) and its OAuth sign-in
 * flow (src/code/mcp-oauth.ts).
 *
 * - Yours: `<state>/mcp.json` (the common `mcpServers` shape), made with `ngtr mcp add`. ngtr has no system keychain,
 *   so the file, and the sign-ins in `<state>/mcp-auth.json`, are readable by you only (mode 600), like ~/.npmrc.
 * - The project's: `.neuralgtr/mcp.json` and `.mcp.json` come from the repo, so they start only after you said yes to
 *   those exact files in the terminal (kept by their hash in `<state>/mcp-approvals.json`; asked again when they
 *   change). With `-p`, `--no-input` or `ngtr host`, nobody is asked and only approved ones start.
 *
 * A local server runs from the project folder, in the sandbox when ngtr runs with `--sandbox` (the app's MCP policy:
 * it may use the network and writes only in the project, temp folders and package caches). Your own hooks and the
 * team's managed policy apply to each call, as to the other tools.
 */

import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { CONNECTORS, connectorById } from "@/lib/connectors/directory";

import { managedPolicy, policyRefusal } from "../src/managed-policy.js";
import { blocks, hookNote, loadHooks } from "../src/code/hooks.js";
import { HttpTransport, McpAuthRequired, McpClient, PROJECT_MCP_FILES, StdioTransport, callReconnecting, mcpToolName, parseMcpConfig, parseServer, projectMcpConfig, withTimeout, type McpServer, type McpTool } from "../src/code/mcp.js";
import { oauth, type Entry } from "../src/code/mcp-oauth.js";
import { SkillChanged, listSkills, loadSkill, skillFiles, skillHash, skillViews, splitSkillName, type McpSkill, type SkillView } from "../src/code/mcp-skills.js";
import { ToolError, commandEnv, mcpPolicy } from "../src/code/rules.js";
import { runHooks } from "../src/code/run-tool.js";
import { sandboxArgv, sandboxAvailable, tempDirs, type Project } from "../src/code/tools.js";
import { formatter } from "@/lib/i18n/core";
import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";

const say = translator("ngtr.mcp", ngtrLocale);

const CONNECT_MS = 30_000;
const CALL_MS = 5 * 60_000;

type Scope = "user" | "project";

function readJson(file: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(readFileSync(file, "utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function writeJson(dir: string, file: string, v: unknown): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify(v, null, 2)}\n`, { mode: 0o600 });
}

// ---------- your servers ----------

export const userMcpFile = (state: string) => path.join(state, "mcp.json");

/** Your servers; a broken file is an error naming it, not an empty list. */
export function readUserServers(state: string): Record<string, McpServer> {
  let text: string;
  try {
    text = readFileSync(userMcpFile(state), "utf8");
  } catch {
    return {};
  }
  return parseMcpConfig(text, userMcpFile(state));
}

/**
 * `ngtr mcp add <name> <command> [args...]` or `ngtr mcp add <name> <url>`, with `--env K=V` and `--header K:V`.
 * Checked as the app checks a server (src/code/mcp.ts parseServer) before it is saved; the same name is replaced.
 */
export function addUserServer(state: string, name: string, words: string[], env: string[], headers: string[]): McpServer {
  // `ngtr mcp add notion`: a connector from the directory (web/src/lib/connectors/directory.ts) by its id.
  const connector = !words.length ? connectorById(name) : undefined;
  if (connector?.token && !headers.length) throw new ToolError(say("connectorNeedsToken", { name: connector.name, url: connector.token.url, id: connector.id, header: connector.token.header, format: connector.token.format.replace("{token}", "<token>") }));
  if (connector) words = [connector.url];
  if (!words.length) throw new ToolError(say("ngtrMcpAddNameCommand"));
  const pairs = (list: string[], sep: string, what: string) =>
    Object.fromEntries(
      list.map((x) => {
        const i = x.indexOf(sep);
        if (i < 1) throw new ToolError(say("needsTheFormNamevalue", { what, value: x.slice(0, 40), sep }));
        return [x.slice(0, i).trim(), x.slice(i + 1).trim()];
      }),
    );
  const remote = /^https?:\/\//i.test(words[0]);
  if (remote && words.length > 1) throw new ToolError(say("aRemoteServerIsOnly"));
  if (remote && env.length) throw new ToolError(say("envIsForALocal"));
  if (!remote && headers.length) throw new ToolError(say("headerIsForARemote"));
  const server = parseServer(name, remote ? { url: words[0], headers: pairs(headers, ":", "--header") } : { command: words[0], args: words.slice(1), env: pairs(env, "=", "--env") });
  const all = readJson(userMcpFile(state));
  const servers = { ...((all.mcpServers as Record<string, unknown>) ?? {}), [name]: server.type === "http" ? { url: server.url, headers: server.headers } : { command: server.command, args: server.args, env: server.env } };
  if (Object.keys(servers).length > 20) throw new ToolError(say("atMost20McpServers"));
  writeJson(state, userMcpFile(state), { ...all, mcpServers: servers });
  return server;
}

/** `ngtr mcp connectors`: the directory, one line each. */
export function connectorsText(): string {
  const width = Math.max(...CONNECTORS.map((c) => c.id.length));
  const how = { oauth: say("connectorSignsIn"), token: say("connectorToken"), none: say("connectorPublic") };
  return say("connectorsList", { list: CONNECTORS.map((c) => `  ${c.id.padEnd(width)}  ${c.name} (${how[c.auth]})`).join("\n") });
}

export function removeUserServer(state: string, name: string): boolean {
  const all = readJson(userMcpFile(state));
  const servers = { ...((all.mcpServers as Record<string, unknown>) ?? {}) };
  if (!(name in servers)) return false;
  delete servers[name];
  writeJson(state, userMcpFile(state), { ...all, mcpServers: servers });
  return true;
}

// ---------- the project's servers ----------

async function readProject(root: string) {
  const found: { file: string; text: string }[] = [];
  for (const file of PROJECT_MCP_FILES) {
    const text = await readFile(path.join(root, file), "utf8").catch(() => null);
    if (text !== null) found.push({ file, text });
  }
  return projectMcpConfig(found);
}

const approvalsFile = (state: string) => path.join(state, "mcp-approvals.json");
const approved = (state: string, root: string, hash: string) => readJson(approvalsFile(state))[root] === hash;
function approve(state: string, root: string, hash: string): void {
  writeJson(state, approvalsFile(state), { ...readJson(approvalsFile(state)), [root]: hash });
}

// ---------- sign-ins ----------

/** Sign-ins to remote servers, kept in `<state>/mcp-auth.json`, readable by you only. */
export function mcpAuth(state: string, open: (url: string) => void) {
  const file = path.join(state, "mcp-auth.json");
  return oauth({
    load: async (key) => (readJson(file)[key] as Entry | undefined) ?? null,
    save: async (key, entry) => {
      const all = readJson(file);
      if (entry) all[key] = entry;
      else delete all[key];
      writeJson(state, file, all);
    },
    open,
    app: "ngtr",
  });
}

/** Opens a page in the system's browser, and always prints it too (a terminal over SSH has no browser to open). */
export function openInBrowser(url: string): void {
  process.stderr.write(say("openingYourBrowserToSign", { url }));
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => undefined).unref();
}

// ---------- the agent host's calls ----------

export interface McpToolView {
  name: string;
  server: string;
  tool: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
}

export interface McpServerView {
  name: string;
  scope: Scope;
  tools: McpToolView[];
  /** Skills it offers (docs/product/code.md#skills-from-mcp-servers). */
  skills?: SkillView[];
  error: string | null;
  needsSignIn: boolean;
}

/**
 * The `code:mcp-tools` / `code:mcp-call` answers for one project. `ask` puts a yes/no question to the person at the
 * terminal; null when nobody is there. Servers start on the first `tools()` and stay up until `close()`. `extra` adds
 * servers the program that started ngtr passed (an editor, over ACP: cli/acp.ts); one replaces yours of the same name.
 */
interface Conn {
  client: McpClient;
  tools: McpTool[];
  skills: McpSkill[];
}

export function mcpCalls(o: { state: string; root: string; sandbox: boolean; ask: () => ((question: string) => Promise<boolean>) | null; open?: (url: string) => void; extra?: () => Record<string, McpServer> }) {
  const auth = mcpAuth(o.state, o.open ?? openInBrowser);
  const conns = new Map<string, Promise<Conn>>();
  const skilled = new Map<string, { key: string; server: McpServer; skills: SkillView[] }>();
  const routes = new Map<string, { key: string; tool: string; server: McpServer; readOnly: boolean }>();
  const declined = new Set<string>();

  const connect = async (s: McpServer): Promise<Conn> => {
    let client: McpClient;
    if (s.type === "http") client = new McpClient(new HttpTransport(s.url, s.headers, auth.tokenSource(s.url)));
    else {
      const root = realpathSync(o.root);
      const env = { ...commandEnv(process.env, root), ...s.env };
      const [cmd, args] = o.sandbox && sandboxAvailable() ? sandboxArgv(mcpPolicy({ root, home: os.homedir(), tmp: await tempDirs() }), [s.command, ...s.args]) : [s.command, s.args];
      client = new McpClient(new StdioTransport(cmd, args, { cwd: root, env }));
    }
    try {
      await withTimeout(CONNECT_MS, undefined, (signal) => client.connect(signal), say("startingTheMcpServer"));
      const tools = await withTimeout(CONNECT_MS, undefined, (signal) => client.listTools(signal), say("listingTheMcpServerS"));
      // A server whose skills can't be listed still gives its tools.
      return { client, tools, skills: await withTimeout(CONNECT_MS, undefined, (signal) => listSkills(client, signal), say("listingTheMcpServerS")).catch(() => []) };
    } catch (e) {
      client.close();
      throw e;
    }
  };

  /** The server's connection: the one there is, or a new one. */
  const connection = (key: string, server: McpServer) => {
    let c = conns.get(key);
    if (!c) {
      c = connect(server);
      conns.set(key, c);
      const mine = c;
      c.catch(() => conns.get(key) === mine && conns.delete(key));
    }
    return c;
  };

  const servers = async (): Promise<{ list: { name: string; scope: Scope; server: McpServer }[]; errors: McpServerView[] }> => {
    const errors: McpServerView[] = [];
    let mine: Record<string, McpServer> = {};
    try {
      mine = readUserServers(o.state);
    } catch (e) {
      errors.push({ name: "mcp.json", scope: "user", tools: [], error: e instanceof Error ? e.message : String(e), needsSignIn: false });
    }
    mine = { ...mine, ...o.extra?.() };
    const list = Object.entries(mine).map(([name, server]) => ({ name, scope: "user" as Scope, server }));
    const proj = await readProject(o.root);
    if (proj?.error) errors.push({ name: proj.files.join(", "), scope: "project", tools: [], error: proj.error, needsSignIn: false });
    else if (proj && Object.keys(proj.servers).length) {
      let ok = approved(o.state, o.root, proj.hash);
      const ask = o.ask();
      if (!ok && ask && !declined.has(proj.hash)) {
        const names = Object.entries(proj.servers).map(([n, s]) => `    ${n}: ${s.type === "http" ? s.url : [s.command, ...s.args].join(" ")}`);
        ok = await ask(say("thisProjectSAddMcp", { files: formatter().list(proj.files, "and"), count: proj.files.length, list: names.join("\n").slice(0, 3000), sandbox: o.sandbox ? "on" : "off" }));
        if (ok) approve(o.state, o.root, proj.hash);
        else declined.add(proj.hash);
      }
      if (ok) {
        for (const [name, server] of Object.entries(proj.servers)) if (!(name in mine)) list.push({ name, scope: "project", server });
      } else errors.push({ name: proj.files.join(", "), scope: "project", tools: [], error: say("notStartedThisProjectS"), needsSignIn: false });
    }
    return { list, errors };
  };

  return {
    async tools(): Promise<{ servers: McpServerView[] }> {
      const { list, errors } = await servers();
      routes.clear();
      skilled.clear();
      const out = await Promise.all(
        list.map(async ({ name, scope, server }): Promise<McpServerView> => {
          const key = `${scope}:${name}:${JSON.stringify(server)}`;
          try {
            const { tools, skills: offered } = await connection(key, server);
            const skills = skillViews(name, offered);
            if (skills.length) skilled.set(name, { key, server, skills });
            return {
              skills,
              name,
              scope,
              error: null,
              needsSignIn: false,
              // A tool only for the server's apps isn't the model's to call, and a terminal shows no apps.
              tools: tools.filter((t) => t.ui.model).map((t) => {
                const full = mcpToolName(name, t.name);
                routes.set(full, { key, tool: t.name, server, readOnly: t.readOnly });
                return { name: full, server: name, tool: t.name, description: t.description, inputSchema: t.inputSchema, readOnly: t.readOnly };
              }),
            };
          } catch (e) {
            const signIn = e instanceof McpAuthRequired;
            return { name, scope, tools: [], needsSignIn: signIn, error: signIn ? say("asksYouToSignIn", { name }) : e instanceof Error ? e.message : String(e) };
          }
        }),
      );
      return { servers: [...out, ...errors] };
    },

    /** The skills of the servers that were started, for the `/` menu. */
    skills: (): SkillView[] => [...skilled.values()].flatMap((s) => s.skills),

    /**
     * Loads one of a server's skills, once the person at the terminal said yes to exactly its files (kept by their hash
     * in `<state>/mcp-skill-approvals.json`). With nobody there, only one already approved is loaded.
     */
    async skill(name: unknown, file: string | undefined, present: boolean): Promise<{ output: string }> {
      const refused = policyRefusal(managedPolicy(), "skill", { name });
      if (refused) throw new ToolError(refused);
      const at = splitSkillName(name);
      const from = at && skilled.get(at.server);
      if (!at || !from) throw new ToolError(`There is no skill ${String(name).slice(0, 120)}: its MCP server isn't connected.`);
      const c = await connection(from.key, from.server);
      const skill = c.skills.find((s) => s.name === at.skill);
      if (!skill) throw new ToolError(`The MCP server ${at.server} has no skill ${at.skill} any more.`);
      const approvals = path.join(o.state, "mcp-skill-approvals.json");
      const id = `${o.root}:${at.server}:${skill.uri}`;
      const hash = skillHash(JSON.stringify(from.server), skill);
      if (readJson(approvals)[id] !== hash) {
        const ask = present ? o.ask() : null;
        // A no holds for these files until ngtr ends, so the model can't ask again and again.
        if (declined.has(hash)) throw new ToolError("The user didn't allow this skill. Go on without it.");
        const files = skillFiles(skill);
        const ok = !!ask && (await ask(say("useSkill", { name: `${at.server}:${skill.name}`, server: at.server, description: skill.description, count: files.length, files: files.slice(0, 20).join("\n    ") })));
        if (!ok && ask) declined.add(hash);
        if (!ok) throw new ToolError(ask ? "The user didn't allow this skill. Go on without it." : "This skill isn't approved, and no one is at the terminal to approve it. Go on without it.");
        writeJson(o.state, approvals, { ...readJson(approvals), [id]: hash });
      }
      try {
        return { output: await withTimeout(CONNECT_MS, undefined, (signal) => loadSkill(c.client, at.server, skill, file, signal), `Loading the skill ${at.server}:${skill.name}`) };
      } catch (err) {
        // Listed again, so a skill that was changed on purpose is asked about as it is now.
        if (err instanceof SkillChanged) c.skills = await withTimeout(CONNECT_MS, undefined, (signal) => listSkills(c.client, signal), "Listing the MCP server's skills").catch(() => c.skills);
        throw err;
      }
    },

    async call(name: string, args: Record<string, unknown>, signal: AbortSignal, session?: string): Promise<{ output: string; image?: string }> {
      const refused = policyRefusal(managedPolicy(), name, args);
      if (refused) throw new ToolError(refused);
      const r = routes.get(name);
      if (!r) throw new ToolError(`The MCP tool ${name} isn't available (its server was removed or didn't start).`);
      const p: Project = { root: o.root, network: true };
      const hooks = (await loadHooks(null)).user;
      const notes: string[] = [];
      for (const h of await runHooks(p, hooks, "before_tool", { tool: name, args }, signal)) {
        if (blocks(h)) throw new ToolError(`A hook blocked this call.\n${hookNote(h)}`);
        if (h.code !== 0) notes.push(hookNote(h));
      }
      // A server that stopped since the last call is started again (docs/product/code.md#mcp-servers).
      let used: ReturnType<typeof connection> | null = null;
      const conn = {
        get: () => (used = connection(r.key, r.server)),
        drop: (c: { client: McpClient }) => {
          if (conns.get(r.key) === used) conns.delete(r.key);
          c.client.close();
        },
      };
      const out = await callReconnecting(conn, r.readOnly, (c) => withTimeout(CALL_MS, signal, (s) => c.client.callTool(r.tool, args, s, session), `The MCP tool ${name}`));
      for (const h of await runHooks(p, hooks, "after_tool", { tool: name, args, output: out.output.slice(0, 20_000) }, signal)) if (h.code !== 0) notes.push(hookNote(h));
      return notes.length ? { ...out, output: `${out.output}\n\n${notes.join("\n\n")}` } : out;
    },

    close() {
      for (const c of conns.values()) void c.then((x) => x.client.close()).catch(() => undefined);
      conns.clear();
    },
  };
}

/** `ngtr mcp list`: your servers and the project's, without secret values (env and header values are hidden). */
export async function mcpListText(state: string, root: string): Promise<string> {
  const lines: string[] = [];
  const show = (name: string, s: McpServer, note = "") =>
    `  ${name}  ${s.type === "http" ? s.url : [s.command, ...s.args].join(" ")}${Object.keys(s.type === "http" ? s.headers : s.env).length ? `  (${Object.keys(s.type === "http" ? s.headers : s.env).join(", ")} set)` : ""}${note}`;
  const auth = mcpAuth(state, () => undefined);
  try {
    const mine = Object.entries(readUserServers(state));
    const shown = await Promise.all(mine.map(async ([n, s]) => show(n, s, s.type === "http" && (await auth.signedIn(s.url)) ? say("signedIn") : "")));
    lines.push(say("yours2", { value: userMcpFile(state) }), ...(mine.length ? shown : [say("noneYet")]));
  } catch (e) {
    lines.push(say("yours", { value: e instanceof Error ? e.message : String(e) }));
  }
  const proj = await readProject(root);
  if (proj) {
    lines.push("", say("thisProjectS", { value: proj.files.join(", ") }));
    if (proj.error) lines.push(`  ${proj.error}`);
    else {
      const ok = approved(state, root, proj.hash);
      lines.push(...Object.entries(proj.servers).map(([n, s]) => show(n, s)), ok ? "  approved" : say("notApprovedYetNgtrAsks"));
    }
  }
  return `${lines.join("\n")}\n`;
}

/** The address of a remote server by its name (yours, or the project's), for `ngtr mcp auth|logout`. */
export async function remoteServer(state: string, root: string, name: string): Promise<string> {
  const s = readUserServers(state)[name] ?? (await readProject(root))?.servers[name];
  if (!s) throw new ToolError(say("thereIsNoMcpServer", { name }));
  if (s.type !== "http") throw new ToolError(say("runsOnThisComputerOnly", { name }));
  return s.url;
}
