import type { McpAppRef } from "./mcp-apps";

/**
 * The host's side of an MCP app's messages (docs/product/code.md#mcp-apps): JSON-RPC over `postMessage`, by the
 * `io.modelcontextprotocol/ui` extension. Everything the frame sends is checked here; what it may do is what `Host`
 * offers, and each of those asks the user or the desktop app in its turn. The frame's lifecycle is a pure machine.
 */

export const APP_PROTOCOL = "2026-01-26";
/** How long an app may take to say it is ready. */
export const HELLO_MS = 20_000;
const MIN_HEIGHT = 80;
const MAX_HEIGHT = 640;
type Dict = Record<string, unknown>;

/** How tall a frame is that asked for this height. */
export const frameHeight = (asked: number): number => Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(asked)));

/** The app's colours, as CSS has them. */
export interface FrameColours {
  background: string;
  surface: string;
  hover: string;
  text: string;
  muted: string;
  danger: string;
  border: string;
}

/** The theme as the extension names it. */
export const frameTheme = (dark: boolean, c: FrameColours): Dict => ({
  theme: dark ? "dark" : "light",
  styles: {
    variables: {
      "--color-background-primary": c.background,
      "--color-background-secondary": c.surface,
      "--color-background-tertiary": c.hover,
      "--color-text-primary": c.text,
      "--color-text-secondary": c.muted,
      "--color-text-danger": c.danger,
      "--color-border-primary": c.border,
      "--font-sans": "ui-sans-serif, system-ui, sans-serif",
      "--font-mono": "ui-monospace, monospace",
    },
  },
});

/** What a frame is told of where it is, but for the tool. */
export const frameContext = (theme: Dict, locale: string): Dict => ({
  ...theme,
  locale,
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  platform: "desktop",
  containerDimensions: { maxHeight: MAX_HEIGHT },
});
const record = (v: unknown): Dict | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Dict) : null);

// ---------- the lifecycle ----------

export type AppProblem = "failed" | "stopped" | "silent";
export type AppState =
  | { status: "loading"; attempt: number }
  /** Its page is in the frame, and it hasn't said it is ready. */
  | { status: "starting"; attempt: number }
  | { status: "ready"; attempt: number }
  /** `failed`: its page couldn't be read. `stopped`: it broke a rule. `silent`: it never started. */
  | { status: "ended"; attempt: number; problem: AppProblem; error?: string };
export type AppEvent =
  | { type: "loaded"; attempt: number }
  | { type: "initialized"; attempt: number }
  | { type: "problem"; attempt: number; problem: AppProblem; error?: string }
  | { type: "retry" };

export const FIRST: AppState = { status: "loading", attempt: 1 };

export function transition(s: AppState, e: AppEvent): AppState {
  if (e.type === "retry") return s.status === "ended" ? { status: "loading", attempt: s.attempt + 1 } : s;
  if (e.attempt !== s.attempt || s.status === "ended") return s;
  switch (e.type) {
    case "loaded":
      return s.status === "loading" ? { status: "starting", attempt: s.attempt } : s;
    case "initialized":
      return s.status === "starting" ? { status: "ready", attempt: s.attempt } : s;
    case "problem":
      // Slow to say hello isn't a problem once it has.
      if (e.problem === "silent" && s.status !== "starting") return s;
      return { status: "ended", attempt: s.attempt, problem: e.problem, ...(e.error ? { error: e.error } : {}) };
  }
}

// ---------- the messages ----------

export interface Host {
  post: (message: Dict) => void;
  /** Runs one of the same server's tools, after the normal approval. */
  callTool: (name: string, args: Dict) => Promise<unknown>;
  readResource: (uri: string) => Promise<unknown>;
  /** Asks the user; false when they say no. */
  openLink: (url: string) => Promise<boolean>;
  sendMessage: (text: string) => Promise<boolean>;
  resize: (height: number) => void;
  /** It said it is ready. */
  initialized: () => void;
  /** It broke the rules: the frame goes. */
  stop: () => void;
}

export interface AppContext {
  tool: { name: string; inputSchema: Dict };
  args: Dict;
  ref: McpAppRef;
  hostContext: Dict;
}

/** Longest message taken from a frame, as JSON, and how many it may send in ten seconds before it is stopped. */
const MAX_MESSAGE = 1_000_000;
const MAX_BURST = 300;
const BURST_MS = 10_000;
/** Requests of one frame that may wait for an answer at once. */
const MAX_OPEN = 20;
/** Longest message an app may ask to send for the user: they read all of it before they say yes. */
export const MAX_APP_MESSAGE = 4000;

class Refused extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}
const invalid = (message: string) => new Refused(-32602, message);

/** The text of a `ui/message`: one text block, or a list of them. Anything else is refused, never half sent. */
function messageText(p: Dict): string {
  if (p.role !== "user") throw invalid("Only the user's messages can be sent.");
  const parts = Array.isArray(p.content) ? p.content : [p.content];
  const texts = parts.map((x) => {
    const b = record(x);
    if (b?.type !== "text" || typeof b.text !== "string") throw invalid("Only text can be sent.");
    return b.text;
  });
  const text = texts.join("\n\n").trim();
  if (!text || text.length > MAX_APP_MESSAGE) throw invalid(`A message has 1 to ${MAX_APP_MESSAGE} characters.`);
  return text;
}

/** A web address an app may ask to open: http(s), without a name and password in it. */
export function appLink(v: unknown): string {
  try {
    const u = new URL(String(v));
    if ((u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password && u.href.length <= 2000) return u.href;
  } catch {
    // not an address
  }
  throw invalid("That isn't a web address.");
}

/**
 * One frame's bridge. `receive` takes the data of a message that came from this frame's own window (the caller checks
 * that). Nothing is sent to the app before it says it is ready, but the answers to its own requests.
 */
export function createBridge(ctx: AppContext, host: Host, now: () => number = Date.now) {
  let phase: "new" | "greeted" | "ready" | "closed" = "new";
  let open = 0;
  let sent: number[] = [];
  let nextId = 1;

  const post = (m: Dict) => {
    if (phase !== "closed") host.post({ jsonrpc: "2.0", ...m });
  };

  const answer = async (method: string, params: Dict): Promise<unknown> => {
    if (method === "ping") return {};
    if (method === "ui/initialize") {
      if (phase === "new") phase = "greeted";
      return {
        protocolVersion: APP_PROTOCOL,
        hostInfo: { name: "NeuralGTR", version: "1" },
        hostCapabilities: { openLinks: {}, serverTools: {}, serverResources: {}, logging: {}, sandbox: {} },
        hostContext: { ...ctx.hostContext, displayMode: "inline", availableDisplayModes: ["inline"], toolInfo: { tool: ctx.tool } },
      };
    }
    if (phase !== "ready") throw new Refused(-32600, "Not initialized.");
    switch (method) {
      case "tools/call": {
        const args = params.arguments === undefined ? {} : record(params.arguments);
        if (typeof params.name !== "string" || !params.name || params.name.length > 128 || !args) throw invalid("A tool's name and arguments are needed.");
        return host.callTool(params.name, args);
      }
      case "resources/read":
        if (typeof params.uri !== "string" || !params.uri || params.uri.length > 2000) throw invalid("A resource's address is needed.");
        return host.readResource(params.uri);
      case "ui/open-link":
        if (!(await host.openLink(appLink(params.url)))) throw new Refused(-32000, "The user didn't open the link.");
        return {};
      case "ui/message":
        if (!(await host.sendMessage(messageText(params)))) throw new Refused(-32000, "The user didn't send the message.");
        return {};
      // Only the user makes it larger: a page that could cover the window could pass for the app's own.
      case "ui/request-display-mode":
        return { mode: "inline" };
      default:
        throw new Refused(-32601, "Method not found");
    }
  };

  return {
    receive(data: unknown): void {
      if (phase === "closed") return;
      const t = now();
      sent = sent.filter((x) => t - x < BURST_MS);
      sent.push(t);
      if (sent.length > MAX_BURST) return host.stop();
      const m = record(data);
      if (!m || m.jsonrpc !== "2.0") return;
      let size: number;
      try {
        size = JSON.stringify(m).length;
      } catch {
        return host.stop();
      }
      if (size > MAX_MESSAGE) return host.stop();
      // An answer to one of ours (teardown): nothing waits for it.
      if (typeof m.method !== "string") return;
      const params = record(m.params) ?? {};
      if (m.id === undefined) {
        if (m.method === "ui/notifications/initialized" && phase === "greeted") {
          phase = "ready";
          host.initialized();
          post({ method: "ui/notifications/tool-input", params: { arguments: ctx.args } });
          if (ctx.ref.result) post({ method: "ui/notifications/tool-result", params: ctx.ref.result });
        } else if (m.method === "ui/notifications/size-changed" && typeof params.height === "number" && Number.isFinite(params.height)) host.resize(params.height);
        return;
      }
      if (typeof m.id !== "string" && typeof m.id !== "number") return;
      const id = m.id;
      if (open >= MAX_OPEN) return post({ id, error: { code: -32000, message: "Too many requests at once." } });
      open++;
      answer(m.method, params)
        .then(
          (result) => post({ id, result: record(result) ?? {} }),
          (e: unknown) => post({ id, error: { code: e instanceof Refused ? e.code : -32000, message: e instanceof Error ? e.message : "It didn't work." } }),
        )
        .finally(() => open--);
    },
    /** The theme or language changed. */
    context(changed: Dict): void {
      if (phase === "ready") post({ method: "ui/notifications/host-context-changed", params: changed });
    },
    /** The frame is about to go: the app is told, and nothing it still sends counts. */
    close(): void {
      if (phase === "ready") post({ id: `host-${nextId++}`, method: "ui/resource-teardown", params: { reason: "closed" } });
      phase = "closed";
    },
  };
}
