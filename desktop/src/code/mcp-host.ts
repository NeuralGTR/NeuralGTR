/**
 * MCP servers in NeuralGTR Code (docs/product/code.md#mcp-servers), on the main-process side: which servers
 * a project gets, starting and connecting them, and the IPC calls the page uses to list and call their tools.
 *
 * - Yours: saved in the app's data folder (`mcp-servers.json`), made in Settings → Code. Values of `env` and
 *   `headers` (tokens, keys) are encrypted with the system keychain (Electron safeStorage) and never go back to
 *   the page; it only sees their names.
 * - The project's: its `.neuralgtr/mcp.json` and `.mcp.json` (PROJECT_MCP_FILES; the first wins on a name). They come
 *   from the repo, so its servers start only after the user approved those exact files in a native dialog
 *   (trust.ts); a changed file is asked about again.
 *
 * A local (stdio) server runs in the sandbox with `mcpPolicy`: it may read what a command may read and use the
 * network (most servers fetch packages or call an API), but it writes only in the project, temp folders and
 * package caches, and gets `commandEnv` (no app secrets) plus its own env. A remote server is reached from here
 * over http(s) with no credentials in the URL and no redirects (mcp.ts), signed in with OAuth when it asks
 * (mcp-auth.ts), and one connection to it is shared by every project and chat.
 *
 * Servers' resources are offered as two read-only tools per server (`<server>__list_resources`, `__read_resource`),
 * and a server's input form (elicitation) is shown in the app window (`askForm`), never when no one is there.
 */

import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { app, type IpcMainInvokeEvent } from "../app-host/system.js";

import { accountFeatureOn, accountGet, accountRequest, signedInUserId, watchAccount } from "../account.js";
import { keychainAvailable, seal as sealText, unseal as unsealText } from "../keychain.js";
import { placeOf, readAccountConnectors, type ConnectorPlace } from "@/lib/connectors/account";

import { approveFile, forget, isTrusted } from "./trust.js";
import { adoptSignIn, signIn, signInCopy, signOut, signedIn, tokenSource, watchSignIns } from "./mcp-auth.js";
import {
  HttpTransport,
  McpAuthRequired,
  McpClient,
  toolResult,
  StdioTransport,
  callReconnecting,
  PROJECT_MCP_FILES,
  mcpToolName,
  parseMcpConfig,
  parseServer,
  projectMcpConfig,
  serverHash,
  withTimeout,
  type FormAnswer,
  type FormRequest,
  type McpChange,
  type McpServer,
  type McpTool,
  type ProjectMcp,
} from "./mcp.js";
import { SkillChanged, listSkills, loadSkill, skillFiles, skillHash, skillViews, splitSkillName, type McpSkill, type SkillView } from "./mcp-skills.js";
import { ToolError, commandEnv, mcpPolicy } from "./rules.js";
import { sandboxArgv, sandboxAvailable, tempDirs, type Project } from "./tools.js";
import { formatter } from "@/lib/i18n/core";
import { appLocale } from "../app-locale.js";
import { translator } from "../i18n.js";
import { MAX_APP_HTML, UI_OFFER, appPage, appResult, type AppPage, type McpAppRef, type ToolUi } from "@/lib/tools/mcp-apps";
import { mcpAppsOn } from "./mcp-apps.js";

const say = translator("desktop.dialogs", appLocale);

export interface McpProject extends Project {
  id: string;
  name: string;
  /** The project whose approvals count: a worktree goes by those of the one it was made from (host.ts). */
  approvedAs?: string;
}
const trustId = (p: McpProject) => p.approvedAs ?? p.id;

type Scope = "user" | "project";

/** What the page sees of a server: never the values of its env or headers. */
export interface ServerView {
  name: string;
  type: McpServer["type"];
  command?: string;
  args?: string[];
  url?: string;
  envKeys: string[];
  headerKeys: string[];
  /** A remote server: whether the app holds an OAuth sign-in for it, and whether it last asked for one. */
  signedIn?: boolean;
  needsSignIn?: boolean;
  /** One of your remote servers: where it's kept (docs/product/connectors.md#where-a-connector-is-kept). */
  place?: ConnectorPlace;
}

const view = async (name: string, s: McpServer): Promise<ServerView> =>
  s.type === "stdio"
    ? { name, type: "stdio", command: s.command, args: s.args, envKeys: Object.keys(s.env), headerKeys: [] }
    : { name, type: "http", url: s.url, envKeys: [], headerKeys: Object.keys(s.headers), signedIn: await signedIn(s.url), needsSignIn: challenges.has(s.url) };
const views = (servers: Record<string, McpServer>) => Promise.all(Object.entries(servers).map(([n, s]) => view(n, s)));

// ---------- your servers, secrets encrypted ----------

const userFile = () => path.join(app.getPath("userData"), "mcp-servers.json");
type Stored = Record<string, McpServer>;

const seal = async (v: string) => `enc:${(await sealText(v)).toString("base64")}`;
const unseal = (v: string) => (v.startsWith("enc:") ? unsealText(Buffer.from(v.slice(4), "base64")) : Promise.resolve(v));
const mapValues = async (o: Record<string, string>, f: (v: string) => Promise<string>) =>
  Object.fromEntries(await Promise.all(Object.entries(o).map(async ([k, v]) => [k, await f(v)] as const)));

async function readUser(): Promise<{ servers: Stored; error?: string }> {
  let text: string;
  try {
    text = readFileSync(userFile(), "utf8");
  } catch {
    return { servers: {} };
  }
  try {
    const raw = parseMcpConfig(text, "Your MCP servers");
    const servers: Stored = {};
    for (const [n, s] of Object.entries(raw))
      servers[n] = s.type === "stdio" ? { ...s, env: await mapValues(s.env, unseal) } : { ...s, headers: await mapValues(s.headers, unseal) };
    return { servers };
  } catch (e) {
    return { servers: {}, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Saves your servers from the page's list. A value of `null` in env or headers keeps the stored one (the page
 * never has it); a string replaces it. Returns what the page may see.
 */
export async function saveUserServers(list: unknown): Promise<ServerView[]> {
  if (!Array.isArray(list) || list.length > 20) throw new ToolError("At most 20 MCP servers.");
  const old = (await readUser()).servers;
  const out: Stored = {};
  for (const item of list) {
    const o = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const name = String(o.name ?? "").trim();
    if (out[name]) throw new ToolError(`Two MCP servers are named ${name}.`);
    const keep = (field: "env" | "headers") => {
      const given = (o[field] && typeof o[field] === "object" ? o[field] : {}) as Record<string, unknown>;
      const prev = old[name] ? ((old[name] as Record<string, unknown>)[field] as Record<string, string> | undefined) ?? {} : {};
      const merged: Record<string, string> = {};
      for (const [k, v] of Object.entries(given)) {
        if (typeof v === "string") merged[k] = v;
        else if (v === null && typeof prev[k] === "string") merged[k] = prev[k];
      }
      return merged;
    };
    out[name] = parseServer(name, { ...o, env: keep("env"), headers: keep("headers") });
  }
  await writeUser(out);
  closeConnections();
  void keepInAccount(out);
  return userViews(out);
}

async function writeUser(out: Stored): Promise<void> {
  const secret = Object.values(out).some((s) => Object.keys(s.type === "stdio" ? s.env : s.headers).length);
  if (secret && !keychainAvailable()) throw new ToolError("The system keychain isn't available, so tokens and env values can't be stored safely.");
  const sealed: Record<string, unknown> = {};
  for (const [n, s] of Object.entries(out)) sealed[n] = s.type === "stdio" ? { ...s, env: await mapValues(s.env, seal) } : { ...s, headers: await mapValues(s.headers, seal) };
  writeFileSync(userFile(), `${JSON.stringify({ mcpServers: sealed }, null, 2)}\n`, { mode: 0o600 });
}

// ---------- your remote servers kept in the account (docs/product/connectors.md#where-a-connector-is-kept) ----------

/**
 * Which of your remote servers are kept in the account, and whether the account has the latest copy (`pushed`), in
 * the app's data folder: never in a project, so a repo can't move a server or its sign-in to the account. A server
 * not named here is kept only on this computer. Only this process talks to the account's copy (the window never
 * reaches /api/connectors), under Settings → Your data's sync switch. The file names the account they were kept in:
 * signed in to another one, they count as kept only here, so that account's list can't remove them.
 */
type Kept = { place: Exclude<ConnectorPlace, "device">; pushed: boolean };
const placesFile = () => path.join(app.getPath("userData"), "mcp-account.json");

function readPlaces(): Record<string, Kept> {
  try {
    const v = JSON.parse(readFileSync(placesFile(), "utf8")) as { account?: unknown; servers?: Record<string, Kept> };
    if (!v || v.account !== signedInUserId() || !v.servers || typeof v.servers !== "object") return {};
    const out: Record<string, Kept> = {};
    for (const [n, k] of Object.entries(v.servers))
      if (k && (k.place === "account" || k.place === "account-signin")) out[n] = { place: k.place, pushed: k.pushed === true };
    return out;
  } catch {
    return {};
  }
}
const writePlaces = (servers: Record<string, Kept>) => {
  const account = signedInUserId();
  if (account) writeFileSync(placesFile(), `${JSON.stringify({ account, servers }, null, 2)}\n`, { mode: 0o600 });
};

const accountOn = () => accountFeatureOn("sync");

/** Sends one server to the account: its name and address, and its sign-in only when it's kept with it. */
async function pushServer(name: string, s: McpServer, place: Kept["place"]): Promise<boolean> {
  if (s.type !== "http" || !accountOn()) return false;
  const withSignIn = place === "account-signin";
  return accountRequest("PUT", "/api/connectors", { name, url: s.url, signIn: withSignIn, ...(withSignIn ? { headers: s.headers, oauth: await signInCopy(s.url) } : {}) });
}
const dropServer = (name: string) => (accountOn() ? accountRequest("DELETE", `/api/connectors?name=${encodeURIComponent(name)}`) : Promise.resolve(false));

/** After your servers changed: the account gets the kept ones again, and loses the ones you removed. */
async function keepInAccount(out: Stored): Promise<void> {
  const places = readPlaces();
  for (const [name, k] of Object.entries(places)) {
    const s = out[name];
    if (!s || s.type !== "http") {
      delete places[name];
      void dropServer(name);
    } else k.pushed = await pushServer(name, s, k.place);
  }
  writePlaces(places);
}

/**
 * Where one of your remote servers is kept: only here, in the account, or in the account with its sign-in. Moving it
 * back to this computer takes it out of the account (and its sign-in with it); the copy here stays.
 */
export async function setServerPlace(name: string, place: unknown): Promise<ServerView[]> {
  if (place !== "device" && place !== "account" && place !== "account-signin") throw new ToolError("Choose where to keep the connector.");
  const { servers } = await readUser();
  const s = servers[name];
  if (!s || s.type !== "http") throw new ToolError(`There is no remote MCP server named ${name}.`);
  if (place !== "device" && !accountOn()) throw new ToolError("Sign in to your NeuralGTR account, with sync on in Settings → Your data, to keep connectors there.");
  const places = readPlaces();
  if (place === "device") {
    delete places[name];
    writePlaces(places);
    if (!(await dropServer(name)) && accountOn()) throw new ToolError(`Couldn't take ${name} out of your account. Check your connection and try again.`);
  } else {
    const pushed = await pushServer(name, s, place);
    places[name] = { place, pushed };
    writePlaces(places);
    if (!pushed) throw new ToolError(`Couldn't save ${name} to your account. Check your connection and try again.`);
  }
  return userViews(servers);
}

let lastPull = 0;
/**
 * Brings this computer's servers in line with the account's copy, at most once a minute unless `force`: a connector
 * kept there that isn't here is added (with its sign-in when it's kept with one and this computer has none), and one
 * removed there on another device is removed here. A server whose last save didn't reach the account is sent again.
 */
async function pullFromAccount(force = false): Promise<void> {
  if (!accountOn() || (!force && Date.now() - lastPull < 60_000)) return;
  lastPull = Date.now();
  const got = (await accountGet("/api/connectors")) as { connectors?: unknown } | null;
  if (!got) return;
  const remote = readAccountConnectors(got.connectors);
  const { servers, error } = await readUser();
  if (error) return;
  const places = readPlaces();
  let changed = false;
  for (const c of remote) {
    const here = servers[c.name];
    if (!here) {
      servers[c.name] = { type: "http", url: c.url, headers: c.headers };
      changed = true;
    } else if (here.type !== "http" || here.url !== c.url) continue;
    places[c.name] = { place: placeOf(c), pushed: true };
    if (c.signIn && c.oauth) await adoptSignIn(c.url, c.oauth);
  }
  for (const [name, k] of Object.entries(places)) {
    if (remote.some((c) => c.name === name)) continue;
    if (k.pushed) {
      // Removed from the account on another device.
      delete servers[name];
      delete places[name];
      changed = true;
    } else if (servers[name]) k.pushed = await pushServer(name, servers[name], k.place);
  }
  if (changed) {
    await writeUser(servers);
    closeConnections();
  }
  writePlaces(places);
}

/** Starts keeping the account's copy current: on signing in, and whenever a kept server's sign-in changes. */
export function watchServersInAccount(): void {
  watchAccount(() => void pullFromAccount(true).catch(() => undefined));
  watchSignIns((url) => {
    void (async () => {
      const places = readPlaces();
      const { servers } = await readUser();
      for (const [name, k] of Object.entries(places)) {
        const s = servers[name];
        if (k.place === "account-signin" && s?.type === "http" && s.url === url) k.pushed = await pushServer(name, s, k.place);
      }
      writePlaces(places);
    })().catch(() => undefined);
  });
}

const userViews = async (servers: Stored) => {
  const places = readPlaces();
  return (await views(servers)).map((v) => (v.type === "http" ? { ...v, place: places[v.name]?.place ?? ("device" as const) } : v));
};

// ---------- the project's MCP files ----------

async function readProject(root: string): Promise<ProjectMcp | null> {
  const found: { file: string; text: string }[] = [];
  for (const file of PROJECT_MCP_FILES) {
    const text = await readFile(path.join(root, file), "utf8").catch(() => null);
    if (text !== null) found.push({ file, text });
  }
  return projectMcpConfig(found);
}

/** For Settings and the Inspector: your servers and the project's, without secret values. */
export async function listServers(p: McpProject | null) {
  await pullFromAccount().catch(() => undefined);
  const user = await readUser();
  const proj = p ? await readProject(p.root) : null;
  return {
    user: await userViews(user.servers),
    userError: user.error ?? null,
    project: proj
      ? { servers: await views(proj.servers), error: proj.error ?? null, trusted: !!p && !!proj.hash && isTrusted("mcp", trustId(p), proj.hash) }
      : null,
  };
}

export function untrustProject(p: McpProject): void {
  forget("mcp", trustId(p));
}

// ---------- connections ----------

interface Conn {
  client: McpClient;
  tools: McpTool[];
  skills: McpSkill[];
}
const conns = new Map<string, Promise<Conn>>();
/** What a model's tool name runs: one of the server's tools, or listing or reading its resources. */
type Route = {
  key: string;
  kind: "tool" | "list-resources" | "read-resource";
  tool: string;
  readOnly: boolean;
  /** The tool's app and who may call it; unset for the resource tools. */
  ui?: ToolUi;
  inputSchema?: Record<string, unknown>;
  /** Its server as it was started (approved, for one of a project's), to start it again when it is gone. */
  server: { name: string; config: McpServer };
};
/** Per project: the model's tool name -> which connection and what it runs. */
const routes = new Map<string, Map<string, Route>>();
/** Per project: the servers it last got, whose skills it may use. */
const skillServers = new Map<string, Map<string, { key: string; scope: Scope; server: McpServer; skills: SkillView[] }>>();
/** Remote servers that last refused for want of a sign-in, with their WWW-Authenticate header. */
const challenges = new Map<string, string>();
/** Calls in flight per connection from someone at the app (not an automation): only those may show a form. */
const attended = new Map<string, number>();

const CONNECT_MS = 30_000;
const CALL_MS = 5 * 60_000;

/** Shows a server's input form in the app window; set by host.ts. Without one, forms are declined. */
let formAsker: ((server: string, form: FormRequest, signal: AbortSignal) => Promise<FormAnswer>) | null = null;
export function setFormAsker(fn: typeof formAsker): void {
  formAsker = fn;
}

/** The form goes to the user only while one of their own calls on this connection runs; otherwise it is declined. */
const askFor =
  (key: string, server: string) =>
  async (form: FormRequest, signal: AbortSignal): Promise<FormAnswer> =>
    formAsker && (attended.get(key) ?? 0) > 0 ? formAsker(server, form, signal) : { action: "decline" };

/** A remote server of yours is one connection for every project and chat; anything else is per project. */
const keyFor = (p: McpProject, scope: Scope, name: string, s: McpServer) =>
  scope === "user" && s.type === "http" ? `shared:${name}:${serverHash(s)}` : `${p.id}:${scope}:${name}:${serverHash(s)}`;

async function connect(p: McpProject, key: string, name: string, s: McpServer): Promise<Conn> {
  let client: McpClient;
  const offers = mcpAppsOn() ? UI_OFFER : {};
  if (s.type === "http") client = new McpClient(new HttpTransport(s.url, s.headers, tokenSource(s.url)), askFor(key, name), offers);
  else {
    const root = realpathSync(p.root);
    const env = { ...commandEnv(process.env, root), ...s.env };
    const [cmd, args] = sandboxAvailable() ? sandboxArgv(mcpPolicy({ root, home: os.homedir(), tmp: await tempDirs() }), [s.command, ...s.args]) : [s.command, s.args];
    client = new McpClient(new StdioTransport(cmd, args, { cwd: root, env }), askFor(key, name), offers);
  }
  try {
    await withTimeout(CONNECT_MS, undefined, (signal) => client.connect(signal), "Starting the MCP server");
    const tools = await withTimeout(CONNECT_MS, undefined, (signal) => client.listTools(signal), "Listing the MCP server's tools");
    // A server whose skills can't be listed still gives its tools.
    const skills = await withTimeout(CONNECT_MS, undefined, (signal) => listSkills(client, signal), "Listing the MCP server's skills").catch(() => []);
    if (s.type === "http") challenges.delete(s.url);
    return { client, tools, skills };
  } catch (e) {
    client.close();
    if (e instanceof McpAuthRequired && s.type === "http") challenges.set(s.url, e.challenge);
    throw e;
  }
}

function connection(key: string, p: McpProject, name: string, s: McpServer): Promise<Conn> {
  let c = conns.get(key);
  if (!c) {
    c = connect(p, key, name, s);
    conns.set(key, c);
    c.catch(() => conns.delete(key));
  }
  return c;
}

/** One call's connection for `callReconnecting`: started again from the route's settings when it is gone. */
function reconnecting(p: McpProject, r: Route) {
  let used: Promise<Conn> | null = null;
  return {
    get: () => (used = connection(r.key, p, r.server.name, r.server.config)),
    drop: (c: Conn) => {
      // Another call may have connected again already: only the connection this call used is forgotten.
      if (conns.get(r.key) === used) conns.delete(r.key);
      c.client.close();
    },
  };
}

/** Closes servers: one project's (shared ones stay), or all of them (saving your servers, quitting). */
export function closeConnections(projectId?: string): void {
  for (const [key, c] of conns) {
    if (projectId && !key.startsWith(`${projectId}:`)) continue;
    conns.delete(key);
    void c.then((x) => x.client.close()).catch(() => undefined);
  }
  if (projectId) {
    routes.delete(projectId);
    skillServers.delete(projectId);
  } else {
    routes.clear();
    skillServers.clear();
  }
}

export interface ToolSpec {
  name: string;
  server: string;
  tool: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
}

/**
 * Starts (or reuses) every server this project gets and returns their tools. The project's servers are asked
 * about first; a server that fails is reported with its error, the others still work.
 */
export async function projectTools(e: IpcMainInvokeEvent | null, p: McpProject) {
  const servers = await userList();
  const proj = await readProject(p.root);
  if (proj && !proj.error && Object.keys(proj.servers).length) {
    const list = Object.entries(proj.servers)
      .map(([n, s]) => `• ${n}: ${s.type === "stdio" ? [s.command, ...s.args].join(" ") : s.url}`)
      .join("\n");
    const ok = p.unattended ? isTrusted("mcp", trustId(p), proj.hash) : await approveFile(e, "mcp", trustId(p), proj.hash, {
      message: say("mcpMessage", { project: p.name }),
      detail: say("mcpDetail", { files: formatter().list(proj.files, "and"), count: proj.files.length, list: list.slice(0, 3000), sandbox: sandboxAvailable() ? "on" : "off" }),
      allow: say("mcpAllow"),
    });
    if (ok) for (const [name, server] of Object.entries(proj.servers)) if (!servers.some((x) => x.name === name)) servers.push({ name, scope: "project", server });
  }
  return startServers(p, servers);
}

/** The names of the project's servers that don't start because their files aren't approved. Yours of the same name does. */
export async function unapprovedServers(p: McpProject): Promise<string[]> {
  const proj = await readProject(p.root);
  if (!proj || proj.error || isTrusted("mcp", trustId(p), proj.hash)) return [];
  const mine = (await readUser()).servers;
  return Object.keys(proj.servers).filter((name) => !Object.hasOwn(mine, name));
}

/**
 * Hears what one server says changed until `signal` ends, for an automation (automation-watch.ts). Yours, or one of the
 * project's when its files are approved: no one is there to ask, so an unapproved one is refused.
 */
export async function watchServer(p: McpProject, w: { server: string; on: string; uri?: string }, onChange: (c: McpChange) => void, signal: AbortSignal, ready: () => void): Promise<void> {
  let at = (await userList()).find((x) => x.name === w.server) as { scope: Scope; server: McpServer } | undefined;
  if (!at) {
    const proj = await readProject(p.root);
    const server = proj && !proj.error && Object.hasOwn(proj.servers, w.server) ? proj.servers[w.server] : undefined;
    if (server && !isTrusted("mcp", trustId(p), proj!.hash)) throw new ToolError(`${w.server} comes with the project and isn't approved. Open a Code session in it to approve its MCP servers.`);
    if (server) at = { scope: "project", server };
  }
  if (!at) throw new ToolError(`There is no MCP server named ${w.server}.`);
  const c = await connection(keyFor(p, at.scope, w.server, at.server), p, w.server, at.server);
  await c.client.watch({ uris: w.uri === undefined ? [] : [w.uri], lists: w.uri === undefined ? [w.on as "tools"] : [] }, onChange, signal, ready);
}

const userList = async () => Object.entries((await readUser()).servers).map(([name, server]) => ({ name, scope: "user" as Scope, server }));

/** The model's names for a server's resource tools; left out when the server has real tools of those names. */
const RESOURCE_TOOLS = [
  {
    tool: "list_resources",
    kind: "list-resources" as const,
    description: (name: string) => `Lists the resources the MCP server ${name} offers (files, documents, records): each one's URI, name and type. Read one with the read_resource tool of the same server.`,
    inputSchema: { type: "object", properties: {} },
  },
  {
    tool: "read_resource",
    kind: "read-resource" as const,
    description: (name: string) => `Reads one resource of the MCP server ${name} by its URI (from list_resources, or a link a tool returned).`,
    inputSchema: { type: "object", properties: { uri: { type: "string", description: "The resource's URI." } }, required: ["uri"] },
  },
];

async function startServers(p: McpProject, servers: { name: string; scope: Scope; server: McpServer }[]) {
  const route = new Map<string, Route>();
  const skilled: NonNullable<ReturnType<typeof skillServers.get>> = new Map();
  const results = await Promise.all(
    servers.map(async ({ name, scope, server }) => {
      const key = keyFor(p, scope, name, server);
      try {
        const c = await connection(key, p, name, server);
        const tools: ToolSpec[] = c.tools.flatMap((t) => {
          const full = mcpToolName(name, t.name);
          route.set(full, { key, kind: "tool", tool: t.name, readOnly: t.readOnly, ui: t.ui, inputSchema: t.inputSchema, server: { name, config: server } });
          return t.ui.model ? [{ name: full, server: name, tool: t.name, description: t.description, inputSchema: t.inputSchema, readOnly: t.readOnly }] : [];
        });
        if (c.client.hasResources)
          for (const r of RESOURCE_TOOLS) {
            const full = mcpToolName(name, r.tool);
            if (route.has(full)) continue;
            route.set(full, { key, kind: r.kind, tool: r.tool, readOnly: true, server: { name, config: server } });
            tools.push({ name: full, server: name, tool: r.tool, description: r.description(name), inputSchema: r.inputSchema, readOnly: true });
          }
        const skills = skillViews(name, c.skills);
        if (skills.length) skilled.set(name, { key, scope, server, skills });
        return { name, scope, tools, skills, error: null, needsSignIn: server.type === "http" && challenges.has(server.url) };
      } catch (err) {
        return { name, scope, tools: [] as ToolSpec[], skills: [] as SkillView[], error: err instanceof Error ? err.message : String(err), needsSignIn: err instanceof McpAuthRequired };
      }
    }),
  );
  routes.set(p.id, route);
  skillServers.set(p.id, skilled);
  return { servers: results };
}

/** The skills of the servers this project last got, without starting any: for the `/` menu and the Skills tab. */
export const connectedSkills = (projectId: string): SkillView[] => [...(skillServers.get(projectId)?.values() ?? [])].flatMap((s) => s.skills);

/**
 * Loads one skill of a server the project got (docs/product/code.md#skills-from-mcp-servers), after the user approved
 * exactly its files. With no one there (`present: false`, an automation), only one already approved is loaded.
 */
export async function mcpSkill(e: IpcMainInvokeEvent | null, p: McpProject, name: unknown, file: string | undefined, present: boolean): Promise<{ output: string }> {
  const at = splitSkillName(name);
  const from = at && skillServers.get(p.id)?.get(at.server);
  if (!at || !from) throw new ToolError(`There is no skill ${String(name).slice(0, 120)}: its MCP server isn't connected.`);
  const c = await connection(from.key, p, at.server, from.server);
  const skill = c.skills.find((s) => s.name === at.skill);
  if (!skill) throw new ToolError(`The MCP server ${at.server} has no skill ${at.skill} any more.`);
  const id = `${trustId(p)}:${from.scope}:${at.server}:${skill.uri}`;
  const hash = skillHash(serverHash(from.server), skill);
  if (!isTrusted("mcp-skill", id, hash)) {
    const files = skillFiles(skill);
    const ok =
      present &&
      (await approveFile(e, "mcp-skill", id, hash, {
        message: say("mcpSkillMessage", { name: `${at.server}:${skill.name}`, project: p.name }),
        detail: say("mcpSkillDetail", { server: at.server, description: skill.description, count: files.length, files: files.slice(0, 20).join("\n") }),
        allow: say("mcpSkillAllow"),
      }));
    if (!ok) throw new ToolError(present ? "The user didn't allow this skill. Go on without it." : "This skill isn't approved, and no one is at the computer to approve it. Go on without it.");
  }
  try {
    return { output: await withTimeout(CONNECT_MS, undefined, (signal) => loadSkill(c.client, at.server, skill, file, signal), `Loading the skill ${at.server}:${skill.name}`) };
  } catch (err) {
    // Listed again, so a skill that was changed on purpose is asked about as it is now.
    if (err instanceof SkillChanged) c.skills = await withTimeout(CONNECT_MS, undefined, (signal) => listSkills(c.client, signal), "Listing the MCP server's skills").catch(() => c.skills);
    throw err;
  }
}

/**
 * Signs in to one remote server by its name (docs/product/code.md#signing-in-to-mcp-servers): yours, or one of the
 * project's once its files are approved. The address comes from the saved settings here, never from the page. Its
 * connection is closed so the next message connects with the new token.
 */
export async function signInServer(p: McpProject | null, name: string, out = false): Promise<void> {
  const mine = (await readUser()).servers[name];
  let server = mine;
  if (!server && p) {
    const proj = await readProject(p.root);
    if (proj && !proj.error && isTrusted("mcp", trustId(p), proj.hash)) server = proj.servers[name];
  }
  if (!server) throw new ToolError(`There is no MCP server named ${name}.`);
  if (server.type !== "http") throw new ToolError(`${name} runs on this computer; only remote servers sign in.`);
  if (out) await signOut(server.url);
  else await signIn(server.url, challenges.get(server.url) ?? "");
  challenges.delete(server.url);
  for (const [key, c] of conns)
    if (key.includes(`:${name}:${serverHash(server)}`)) {
      conns.delete(key);
      void c.then((x) => x.client.close()).catch(() => undefined);
    }
}

// ---------- chats (docs/product/code.md#mcp-servers-in-chats) ----------

/**
 * Chats have no project, so they get only your servers (never a repo's files), run from an empty folder of their
 * own in the app's data folder: a local server writes only there, in temp folders and package caches. No network
 * switch: like a project's, it may use the network. The id can't be a project's (those are UUIDs).
 */
export function chatProject(): McpProject {
  const root = path.join(app.getPath("userData"), "mcp-chat");
  mkdirSync(root, { recursive: true });
  return { id: "@chats", name: "chats", root, network: true };
}

export const chatTools = async () => startServers(chatProject(), await userList());

/** Whether a chat's call may run without asking: only a tool the server marks as read-only, decided here, never by the page. */
export function chatToolReadOnly(name: string): boolean {
  return !!routes.get(chatProject().id)?.get(name)?.readOnly;
}

export const callChatTool = (name: string, args: Record<string, unknown>, signal: AbortSignal) => callTool(chatProject(), name, args, signal);

/**
 * Calls one MCP tool by the name the model used. `present` says someone is at the app (not an automation run), so a
 * form the server asks for during the call may be shown to them.
 */
export async function callTool(p: McpProject, name: string, args: Record<string, unknown>, signal: AbortSignal, present = true, session?: string) {
  const r = routes.get(p.id)?.get(name);
  if (!r || r.ui?.model === false) throw new ToolError(`The MCP tool ${name} isn't available (its server was removed or didn't start).`);
  const using = <T>(use: (c: Conn) => Promise<T>) => callReconnecting(reconnecting(p, r), r.readOnly, use);
  if (r.kind === "list-resources") {
    const list = await using((c) => withTimeout(CONNECT_MS, signal, (s) => c.client.listResources(s), `Listing ${name}'s resources`));
    if (!list.length) return { output: "The server lists no resources." };
    return { output: list.map((x) => `${x.uri}  ${x.name}${x.mimeType ? ` (${x.mimeType})` : ""}${x.description ? ` - ${x.description}` : ""}`).join("\n") };
  }
  if (r.kind === "read-resource") {
    const uri = typeof args.uri === "string" ? args.uri.trim() : "";
    if (!uri) throw new ToolError("uri is required: the resource's URI, from list_resources.");
    return using((c) => withTimeout(CALL_MS, signal, (s) => c.client.readResource(uri, s), `Reading ${uri}`));
  }
  const raw = await runTool(p, r, name, args, signal, present, session);
  const out = toolResult(raw);
  return r.ui?.uri && mcpAppsOn() ? { ...out, app: { server: r.server.name, result: appResult(raw, out.output) } satisfies McpAppRef } : out;
}

/** Runs a server's tool; `present`: someone is at the app, so a form the server asks for meanwhile may be shown. */
async function runTool(p: McpProject, r: Route, name: string, args: Record<string, unknown>, signal: AbortSignal, present: boolean, session?: string): Promise<unknown> {
  if (present) attended.set(r.key, (attended.get(r.key) ?? 0) + 1);
  try {
    return await callReconnecting(reconnecting(p, r), r.readOnly, (c) => withTimeout(CALL_MS, signal, (s) => c.client.callRaw(r.tool, args, s, session), `The MCP tool ${name}`));
  } finally {
    if (present) attended.set(r.key, (attended.get(r.key) ?? 1) - 1);
  }
}

// ---------- apps (docs/product/code.md#mcp-apps) ----------

/** The tool whose app a call shows. By its name alone: the page's address comes from the server's list, never from a saved session. */
function appRoute(p: McpProject, name: string): Route & { ui: ToolUi & { uri: string } } {
  if (!mcpAppsOn()) throw new ToolError("Apps from MCP servers are turned off in Settings.");
  const r = routes.get(p.id)?.get(name);
  if (!r) throw new ToolError("The app's MCP server isn't connected.");
  if (!r.ui?.uri) throw new ToolError("This tool has no app any more.");
  return r as Route & { ui: ToolUi & { uri: string } };
}

/** An app's page, read from its server and checked, with what the frame may reach. */
export async function openApp(p: McpProject, name: string): Promise<AppPage & { server: string; tool: { name: string; inputSchema: Record<string, unknown> } }> {
  const r = appRoute(p, name);
  const parts = await callReconnecting(reconnecting(p, r), true, (c) => withTimeout(CONNECT_MS, undefined, (s) => c.client.readContents(r.ui.uri, s), "Reading the app's page"));
  return { ...appPage(r.ui.uri, parts), server: r.server.name, tool: { name: r.tool, inputSchema: r.inputSchema ?? {} } };
}

/** A resource an app asks for, from its own server only. */
export async function readForApp(p: McpProject, name: string, uri: string): Promise<{ contents: unknown[] }> {
  const r = appRoute(p, name);
  const parts = await callReconnecting(reconnecting(p, r), true, (c) => withTimeout(CONNECT_MS, undefined, (s) => c.client.readContents(uri, s), `Reading ${uri.slice(0, 200)}`));
  const contents = parts.map(({ meta, ...c }) => ({ ...c, _meta: meta }));
  if (JSON.stringify(contents).length > MAX_APP_HTML) throw new ToolError("That resource is too large for an app.");
  return { contents };
}

/** The tool an app asks for: one of its own server's, and one the server lets its apps call. `name` is what rules and approvals know it by. */
export function appCall(p: McpProject, origin: string, tool: string): { name: string; server: string; readOnly: boolean; run: (args: Record<string, unknown>, signal: AbortSignal) => Promise<Record<string, unknown>> } {
  const from = appRoute(p, origin);
  const at = [...(routes.get(p.id) ?? [])].find(([, r]) => r.key === from.key && r.kind === "tool" && r.tool === tool);
  if (!at || !at[1].ui?.app) throw new ToolError(`The app can't use ${tool.slice(0, 128)}: its server has no such tool for apps.`);
  const [name, r] = at;
  return { name, server: r.server.name, readOnly: r.readOnly, run: async (args, signal) => appResult(await runTool(p, r, name, args, signal, true), "The result is too large for the app.") };
}
