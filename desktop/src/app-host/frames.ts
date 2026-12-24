/**
 * Pages of others in the native app (docs/product/desktop-core.md#pages-of-servers-and-plugins): an MCP server's app and a
 * plugin's panel. The window only shows the page and passes on what it says as text. What that means is decided here, by the web
 * app's own code (web/src/lib/tools/mcp-app-bridge.ts), and what needs a yes is asked by the window, outside the page.
 */

import { readFileSync, renameSync, writeFileSync } from "node:fs";

import { panelCall, panelOf, panelStart, type PanelRef } from "@/lib/desktop/plugin-panels";
import { FIRST, HELLO_MS, createBridge, frameContext, frameHeight, frameTheme, transition, type AppEvent, type AppState, type FrameColours } from "@/lib/tools/mcp-app-bridge";
import { appDocument, sitesOf, type AppPage, type McpAppRef } from "@/lib/tools/mcp-apps";

type Dict = Record<string, unknown>;
type Call = (channel: string, arg: unknown) => Promise<unknown>;

/** What the window is told about a frame. */
export type FrameNotice = { id: number } & (
  | { post: string }
  | { ask: { id: number; kind: "link" | "message"; text: string } }
  | { height: number }
  | { ready: true }
  /** `failed` never comes here: that is the answer to opening it. */
  | { ended: "stopped" | "silent" }
);

/** Frames open at once, and how often one page may begin anew in ten seconds. */
const MAX_FRAMES = 50;
const MAX_STARTS = 10;
/** Questions of one frame that may wait; the rest are a no. */
const MAX_ASKS = 3;

/**
 * Runs in the page before anything of its own. The page speaks to its parent, as in a frame; here it has none, so it is its
 * own parent, and what it says to it in the protocol goes to the window. It guards nothing: the page may do the same itself.
 */
const SPEAKS = `<script>(() => {
  const post = window.postMessage.bind(window);
  window.postMessage = (m, ...to) => (m && m.jsonrpc === "2.0" ? window.ipc.postMessage(JSON.stringify(m)) : post(m, ...to));
  addEventListener("everglass", (e) => dispatchEvent(new MessageEvent("message", { data: JSON.parse(e.detail), source: window })));
})()</script>`;

export const frameDocument = (page: AppPage): string => appDocument({ ...page, html: SPEAKS + page.html });

const dict = (v: unknown): Dict => (v && typeof v === "object" && !Array.isArray(v) ? (v as Dict) : {});
const COLOURS = ["background", "surface", "hover", "text", "muted", "danger", "border"] as const;

function themeOf(v: unknown): Dict {
  const t = dict(v);
  const colour = (name: string) => (typeof t[name] === "string" && /^#[0-9a-f]{6,8}$/i.test(t[name]) ? t[name] : "#808080");
  return frameTheme(t.dark === true, Object.fromEntries(COLOURS.map((c) => [c, colour(c)])) as unknown as FrameColours);
}

/** What panels keep, in one file of the app's own. */
function panelFile(file: () => string) {
  let kept: Map<string, string> | null = null;
  const all = () => {
    if (kept) return kept;
    try {
      kept = new Map(Object.entries(dict(JSON.parse(readFileSync(file(), "utf8")))).filter((e): e is [string, string] => typeof e[1] === "string"));
    } catch {
      kept = new Map();
    }
    return kept;
  };
  const save = () => {
    writeFileSync(`${file()}.new`, JSON.stringify(Object.fromEntries(all())), { mode: 0o600 });
    renameSync(`${file()}.new`, file());
  };
  return {
    getItem: (key: string) => all().get(key) ?? null,
    setItem: (key: string, value: string) => {
      all().set(key, value);
      save();
    },
    forget: (plugin: string) => {
      const gone = [...all().keys()].filter((k) => panelOf(k, plugin));
      for (const k of gone) all().delete(k);
      if (gone.length) save();
    },
  };
}

/** Whose page it is, and what it may reach. */
interface Maker {
  load(retry: boolean): Promise<AppPage & { tool: { name: string; inputSchema: Dict } }>;
  args: Dict;
  ref(): McpAppRef;
  call(tool: string, args: Dict): Promise<unknown>;
  read(uri: string): Promise<unknown>;
}

interface Frame {
  bridge?: ReturnType<typeof createBridge>;
  begin: () => void;
  starts: number[];
  /** It greeted already. */
  begun: boolean;
  asks: Map<number, (yes: boolean) => void>;
  theme: Dict;
  close(): void;
}

export function openFrames(o: { call: Call; notice: (channel: string, data: unknown) => void; file: () => string; locale: () => string }) {
  const frames = new Map<number, Frame>();
  const store = panelFile(o.file);
  let last = 0;
  let asked = 0;

  /** `of.session`, `of.tool`: the session's call that showed the app; without them it is a chat's. */
  const server = (of: Dict): Maker => {
    const name = String(of.name ?? "");
    const session = typeof of.session === "string" ? of.session : null;
    const from = { project: session === null ? "@chats" : String(of.project ?? ""), name };
    return {
      load: (retry) => o.call("code:mcp-app", { ...from, start: retry }) as ReturnType<Maker["load"]>,
      args: dict(of.args),
      ref: () => ({ server: String(of.server ?? ""), ...(of.result === undefined ? {} : { result: dict(of.result) }) }),
      call: (tool, args) =>
        session === null
          ? o.call("chat:mcp-app-call", { name, tool, args })
          : o.call("agent:command", { type: "session.mcp-app-call", id: session, toolId: String(of.tool ?? ""), tool, args }),
      read: (uri) => o.call("code:mcp-app", { ...from, read: uri }),
    };
  };
  const plugin = (of: Dict): Maker => {
    const project = dict(of.project);
    const at: PanelRef = { plugin: String(of.plugin ?? ""), panel: String(of.panel ?? ""), ...(typeof project.id === "string" ? { project: { id: project.id, name: String(project.name ?? "") } } : {}) };
    return {
      load: async () => ({
        ...((await o.call("code:plugin-page", { project: at.project?.id, id: at.plugin, panel: at.panel })) as { html: string }),
        domains: { connect: [], resource: [] },
        tool: { name: at.panel, inputSchema: { type: "object" } },
      }),
      args: at.project ? { project: at.project.name } : {},
      ref: () => panelStart(at, store),
      call: (tool, args) => panelCall(at, tool, args, store),
      read: () => Promise.reject(new Error("A panel has no resources.")),
    };
  };

  const close = (id: number) => {
    const frame = frames.get(id);
    // First gone, then closed: the page went too, so nothing is told.
    frames.delete(id);
    frame?.close();
  };

  async function open(a: Dict): Promise<{ id: number; html: string; reach: string[] }> {
    if (frames.size >= MAX_FRAMES) throw new Error("Too many apps are open.");
    const of = dict(a.of);
    const maker = of.kind === "plugin" ? plugin(of) : server(of);
    const { tool, ...page } = await maker.load(a.retry === true);
    const id = ++last;
    const tell = (n: Dict) => frames.has(id) && o.notice("app:frame", { id, ...n });
    let state: AppState;
    let turn = 0;
    let hello: ReturnType<typeof setTimeout> | undefined;
    const on = (e: AppEvent) => {
      const before = state;
      state = transition(state, e);
      if (state === before) return;
      if (state.status === "ready") tell({ ready: true });
      if (state.status === "ended") {
        tell({ ended: state.problem });
        close(id);
      }
    };
    const asks: Frame["asks"] = new Map();
    const ask = (kind: "link" | "message", text: string) =>
      new Promise<boolean>((resolve) => {
        if (asks.size >= MAX_ASKS) return resolve(false);
        asks.set(++asked, resolve);
        tell({ ask: { id: asked, kind, text } });
      });
    const refuse = () => {
      for (const answer of asks.values()) answer(false);
      asks.clear();
    };
    const frame: Frame = {
      theme: themeOf(a.theme),
      starts: [],
      begun: false,
      asks,
      begin: () => {
        // The page before this one is gone: what is still answered to it isn't told to the new one.
        const mine = ++turn;
        frame.bridge?.close();
        clearTimeout(hello);
        refuse();
        state = transition(FIRST, { type: "loaded", attempt: 1 });
        hello = setTimeout(() => on({ type: "problem", attempt: 1, problem: "silent" }), HELLO_MS);
        frame.bridge = createBridge(
          { tool, args: maker.args, ref: maker.ref(), hostContext: frameContext(frame.theme, o.locale()) },
          {
            post: (m) => void (mine === turn && tell({ post: JSON.stringify(m) })),
            callTool: maker.call,
            readResource: maker.read,
            openLink: (url) => ask("link", url),
            sendMessage: async (text) => a.says === true && (await ask("message", text)),
            resize: (h) => void tell({ height: frameHeight(h) }),
            initialized: () => on({ type: "initialized", attempt: 1 }),
            stop: () => on({ type: "problem", attempt: 1, problem: "stopped" }),
          },
        );
      },
      close: () => {
        clearTimeout(hello);
        frame.bridge?.close();
        refuse();
      },
    };
    frames.set(id, frame);
    frame.begin();
    return { id, html: frameDocument(page), reach: sitesOf(page.domains) };
  }

  /** What the page said. A page that comes back to the screen begins anew, so its greeting starts it over. */
  function said(a: Dict): void {
    const frame = frames.get(Number(a.id));
    if (!frame || typeof a.text !== "string") return;
    let message: unknown;
    try {
      message = JSON.parse(a.text);
    } catch {
      return;
    }
    if (dict(message).method === "ui/initialize") {
      const now = Date.now();
      frame.starts = [...frame.starts.filter((t) => now - t < 10_000), now];
      if (frame.starts.length > MAX_STARTS) {
        o.notice("app:frame", { id: Number(a.id), ended: "stopped" });
        return close(Number(a.id));
      }
      if (frame.begun) frame.begin();
      frame.begun = true;
    }
    frame.bridge?.receive(message);
  }

  return {
    calls: {
      "app:frame-open": open,
      "app:frame-said": said,
      /** The user's answer to what a page asked. The window does what they said yes to. */
      "app:frame-answer": (a: Dict) => {
        const asks = frames.get(Number(a.id))?.asks;
        asks?.get(Number(a.ask))?.(a.yes === true);
        asks?.delete(Number(a.ask));
      },
      "app:frame-theme": (a: Dict) => {
        const theme = themeOf(a.theme);
        for (const f of frames.values()) {
          f.theme = theme;
          f.bridge?.context(theme);
        }
      },
      "app:frame-close": (a: Dict) => close(Number(a.id)),
    },
    forget: store.forget,
  };
}
