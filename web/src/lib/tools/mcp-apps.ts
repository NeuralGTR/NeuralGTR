/**
 * MCP Apps (docs/product/code.md#mcp-apps): what the `io.modelcontextprotocol/ui` extension puts in tools and resources,
 * read strictly. An app is a page an MCP server wrote, so nothing in it is trusted: it is shown in a frame of its own on
 * an opaque origin, under the policy written here. Shared by the desktop's main process (desktop/src/code/mcp-host.ts),
 * which fetches the page and runs its calls, and the window, which frames it.
 */

export const UI_EXTENSION = "io.modelcontextprotocol/ui";
export const UI_MIME = "text/html;profile=mcp-app";
/** What the client says it supports; only sent while the user has apps turned on. */
export const UI_OFFER = { [UI_EXTENSION]: { mimeTypes: [UI_MIME] } };

/** Longest page an app may be, in characters. */
export const MAX_APP_HTML = 3_000_000;
/** Longest a kept tool result may be as JSON; past it the app gets the text the model got. */
export const MAX_APP_RESULT = 200_000;
const MAX_DOMAINS = 30;

type Dict = Record<string, unknown>;
const record = (v: unknown): Dict => (v && typeof v === "object" && !Array.isArray(v) ? (v as Dict) : {});

/** The app a tool call came with, kept on the call: the page itself is fetched from the server when it is shown. */
export interface McpAppRef {
  /** The server's name as the user knows it. */
  server: string;
  /** The server's own `tools/call` result, for the app. */
  result?: Dict;
}

/** What a tool says about apps: the page that shows its results, and who may call it. */
export interface ToolUi {
  uri?: string;
  /** The model may call it. */
  model: boolean;
  /** The server's own apps may call it. */
  app: boolean;
}

/** `_meta.ui` of a tool. A visibility that isn't understood lets the model call it, as without one, but no app. */
export function toolUi(meta: unknown): ToolUi {
  const m = record(meta);
  const ui = record(m.ui);
  const at = ui.resourceUri ?? m["ui/resourceUri"];
  const uri = typeof at === "string" && /^ui:\/\/\S{1,2000}$/.test(at) ? at : undefined;
  const list = ui.visibility;
  const known = Array.isArray(list) && list.length > 0 && list.every((x) => x === "model" || x === "app");
  return { ...(uri ? { uri } : {}), model: known ? list.includes("model") : true, app: list === undefined || (known && list.includes("app")) };
}

export interface AppDomains {
  /** Where its scripts may connect to. */
  connect: string[];
  /** Where it may load scripts, styles, pictures, fonts and media from. */
  resource: string[];
}

/**
 * The origins of a list that an app may reach: encrypted, public host names only (`https://api.example.com`,
 * `https://*.example.com`, `wss://…` for connections). Everything else is left out: this computer and the local network
 * above all, since the app's own server answers there, and anything that would end the policy's line.
 */
export function publicOrigins(v: unknown, sockets: boolean): string[] {
  const out = new Set<string>();
  for (const x of Array.isArray(v) ? v.slice(0, 200) : []) {
    const m = typeof x === "string" && x.length <= 300 ? /^(https|wss):\/\/((?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9])(:\d{1,5})?\/?$/i.exec(x) : null;
    if (!m || (m[1].toLowerCase() === "wss" && !sockets)) continue;
    const host = m[2].toLowerCase();
    // `*.com` isn't one site; names that only ever mean a local machine.
    if (host.startsWith("*.") && host.split(".").length < 3) continue;
    if (/\.(localhost|local|internal|intranet|lan|home|corp|arpa|test|invalid|example|onion)$/.test(host)) continue;
    out.add(`${m[1].toLowerCase()}://${host}${m[3] ?? ""}`);
    if (out.size >= MAX_DOMAINS) break;
  }
  return [...out];
}

export interface AppPage {
  html: string;
  domains: AppDomains;
}

/** The sites an app can reach, by name, for the line over it. */
export const sitesOf = (d: AppDomains): string[] => [...new Set([...d.connect, ...d.resource])].map((x) => x.replace(/^\w+:\/\//, ""));

/** The page of a `resources/read` answer. Throws, in words for the user, when it isn't an app's page. */
export function appPage(uri: string, parts: readonly { uri: string; mimeType: string; text?: string; blob?: string; meta: Dict }[]): AppPage {
  const part = parts.find((p) => p.uri === uri);
  if (!part) throw new Error("The server didn't send the app's page.");
  if (part.mimeType.toLowerCase().replace(/\s+/g, "") !== UI_MIME) throw new Error("What the server sent isn't an app's page.");
  if ((part.text ?? part.blob ?? "").length > MAX_APP_HTML * 1.4) throw new Error("The app's page is too large.");
  const html = part.text ?? (part.blob === undefined ? "" : new TextDecoder().decode(Uint8Array.from(atob(part.blob), (c) => c.charCodeAt(0))));
  if (!html.trim()) throw new Error("The app's page is empty.");
  if (html.length > MAX_APP_HTML) throw new Error("The app's page is too large.");
  const csp = record(record(part.meta.ui).csp);
  return { html, domains: { connect: publicOrigins(csp.connectDomains, true), resource: publicOrigins(csp.resourceDomains, false) } };
}

/**
 * The frame's own policy. Stricter than the extension's default: no `'self'` (on this origin it could only ever mean
 * NeuralGTR), no frames inside it, no form that goes anywhere.
 */
export function appPolicy(d: AppDomains): string {
  const from = d.resource.join(" ");
  const add = (base: string) => (from ? `${base} ${from}` : base);
  return [
    "default-src 'none'",
    `script-src ${add("'unsafe-inline'")}`,
    `style-src ${add("'unsafe-inline'")}`,
    `img-src ${add("data: blob:")}`,
    `media-src ${add("data: blob:")}`,
    `font-src ${add("data:")}`,
    `connect-src ${d.connect.join(" ") || "'none'"}`,
    "frame-src 'none'",
    "child-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/** The frame's sandbox: scripts and forms' events, and nothing else. Never `allow-same-origin`, popups or top navigation. */
export const APP_SANDBOX = "allow-scripts allow-forms";

/**
 * The frame's document: our doctype and policy first, then the server's page. The policy is in force before any of the
 * page is read, and a later policy of the page's own can only take more away. A page without colours of its own follows
 * the app's theme: the frame's colour scheme is the app's (app-frame.tsx).
 */
export const appDocument = (page: AppPage): string =>
  `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${appPolicy(page.domains)}"><meta name="referrer" content="no-referrer"><meta name="color-scheme" content="light dark">${page.html}`;

/** A `tools/call` result cut to what an app is given and the call keeps. */
export function appResult(raw: unknown, output: string): Dict {
  const r = record(raw);
  const kept: Dict = {
    content: Array.isArray(r.content) ? r.content : [],
    ...(r.structuredContent !== undefined ? { structuredContent: r.structuredContent } : {}),
    ...(r._meta && typeof r._meta === "object" ? { _meta: r._meta } : {}),
    ...(r.isError === true ? { isError: true } : {}),
  };
  return JSON.stringify(kept).length <= MAX_APP_RESULT ? kept : { content: [{ type: "text", text: output.slice(0, MAX_APP_RESULT) }], ...(r.isError === true ? { isError: true } : {}) };
}
