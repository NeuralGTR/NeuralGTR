"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import { CloseIcon } from "@/components/ui/icons";
import { desktopBridge } from "@/lib/desktop/desktop-bridge";
import { FIRST, createBridge, transition } from "@/lib/tools/mcp-app-bridge";
import { APP_SANDBOX, appDocument, type AppPage, type McpAppRef } from "@/lib/tools/mcp-apps";

/** How long an app may take to say it is ready. */
const HELLO_MS = 20_000;
const MIN_HEIGHT = 80;
const MAX_HEIGHT = 640;

type Ask = { kind: "link" | "message"; text: string; answer: (yes: boolean) => void };

const clean = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Tool)?Error: /, "");

/** The theme as the extension names it, from the colours in use. */
function hostTheme(): Record<string, unknown> {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/\d+/g)?.map(Number) ?? [255, 255, 255];
  return {
    theme: r + g + b < 384 ? "dark" : "light",
    styles: {
      variables: {
        "--color-background-primary": v("--background"),
        "--color-background-secondary": v("--surface"),
        "--color-background-tertiary": v("--hover"),
        "--color-text-primary": v("--foreground"),
        "--color-text-secondary": v("--muted"),
        "--color-text-danger": v("--danger"),
        "--color-border-primary": v("--border"),
        "--font-sans": "ui-sans-serif, system-ui, sans-serif",
        "--font-mono": "ui-monospace, monospace",
      },
    },
  };
}

const headerBtn = "flex min-h-9 shrink-0 items-center rounded-full px-3 text-xs text-muted hover:bg-hover hover:text-foreground";

/** What a frame shows and may ask for. */
export interface AppFrameProps {
  /** Names the maker, over the frame at all times: "App from X". */
  title: string;
  /** The maker's name, in what it asks. */
  by: string;
  /** Who made the page, shown until it is known what it can reach. */
  maker: string;
  /** The button after a problem. */
  again: string;
  /** Another page: it is loaded anew. */
  pageKey: string;
  /** Gets the page; `retry` when the user asked again after a problem. */
  load: (retry: boolean) => Promise<AppPage & { tool: { name: string; inputSchema: Record<string, unknown> } }>;
  args: Record<string, unknown>;
  app: McpAppRef;
  /** A tool of the page's own maker, after whatever approval it needs. */
  call: (tool: string, args: Record<string, unknown>) => Promise<unknown>;
  read: (uri: string) => Promise<unknown>;
  /** Sends a message as the user's, once they said yes; without it the page can't ask. */
  say?: (text: string) => void;
}

/**
 * A page somebody else made (an MCP app, a plugin's panel; docs/product/code.md#mcp-apps, #panels), in a frame that
 * always names its maker. It is fetched when it scrolls into view, runs on an opaque origin under our policy, and reaches
 * the app only through checked messages: links and messages are asked about here, outside the frame, where it can't draw.
 */
export function AppFrame(props: AppFrameProps) {
  const { title, by, maker, again, pageKey } = props;
  const t = useTranslations("chat.mcpApp");
  const locale = useLocale();
  const [state, dispatch] = useReducer(transition, FIRST);
  const [seen, setSeen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [large, setLarge] = useState(false);
  const [page, setPage] = useState<{ attempt: number; page: AppPage; tool: { name: string; inputSchema: Record<string, unknown> } } | null>(null);
  const [height, setHeight] = useState(240);
  const [asks, setAsks] = useState<Ask[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const loads = useRef(0);
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  const { attempt } = state;
  const onDesktop = !!desktopBridge();

  // A long conversation starts only the apps the user gets to.
  useEffect(() => {
    if (seen || !onDesktop || !box.current) return;
    const o = new IntersectionObserver((list) => list.some((x) => x.isIntersecting) && setSeen(true), { rootMargin: "200px" });
    o.observe(box.current);
    return () => o.disconnect();
  }, [seen, onDesktop]);

  useEffect(() => {
    if (!seen || hidden) return;
    let live = true;
    loads.current = 0;
    latest.current.load(attempt > 1).then(
      ({ tool, ...p }) => {
        if (!live) return;
        setPage({ attempt, page: p, tool });
        dispatch({ type: "loaded", attempt });
      },
      (e: unknown) => live && dispatch({ type: "problem", attempt, problem: "failed", error: clean(e) }),
    );
    return () => {
      live = false;
    };
  }, [seen, hidden, attempt, pageKey]);

  const shown = page && page.attempt === attempt && state.status !== "ended" && !hidden ? page : null;
  useEffect(() => {
    if (!shown) return;
    const ask = (kind: Ask["kind"], text: string) =>
      new Promise<boolean>((resolve) =>
        // One question at a time is enough for anything an app does; the rest are a no.
        setAsks((q) => (q.length >= 3 ? (resolve(false), q) : [...q, { kind, text, answer: resolve }])),
      );
    const bridge = createBridge(
      {
        tool: shown.tool,
        args: latest.current.args,
        ref: latest.current.app,
        hostContext: { ...hostTheme(), locale, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, platform: "desktop", containerDimensions: { maxHeight: MAX_HEIGHT } },
      },
      {
        post: (m) => frame.current?.contentWindow?.postMessage(m, "*"),
        callTool: (tool, a) => latest.current.call(tool, a).catch((e: unknown) => Promise.reject(new Error(clean(e)))),
        readResource: (uri) => latest.current.read(uri).catch((e: unknown) => Promise.reject(new Error(clean(e)))),
        openLink: async (url) => {
          const yes = await ask("link", url);
          if (yes) window.open(url, "_blank", "noopener,noreferrer");
          return yes;
        },
        sendMessage: async (text) => {
          if (!latest.current.say) return false;
          const yes = await ask("message", text);
          // A turn may have started while the question was open: then nothing is sent, and the page is told so.
          const say = latest.current.say;
          if (!yes || !say) return false;
          say(text);
          return true;
        },
        resize: (h) => setHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(h)))),
        initialized: () => dispatch({ type: "initialized", attempt }),
        stop: () => dispatch({ type: "problem", attempt, problem: "stopped" }),
      },
    );
    const onMessage = (e: MessageEvent) => {
      // Only this frame's own window, and only while it is still the opaque page we wrote.
      if (e.source && e.source === frame.current?.contentWindow && e.origin === "null") bridge.receive(e.data);
    };
    window.addEventListener("message", onMessage);
    const hello = setTimeout(() => dispatch({ type: "problem", attempt, problem: "silent" }), HELLO_MS);
    const themed = new MutationObserver(() => bridge.context(hostTheme()));
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
    return () => {
      clearTimeout(hello);
      themed.disconnect();
      window.removeEventListener("message", onMessage);
      bridge.close();
      setAsks((q) => (q.forEach((x) => x.answer(false)), []));
    };
  }, [shown, attempt, pageKey, locale]);

  const close = useCallback(() => setLarge(false), []);
  useEffect(() => {
    if (!large) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [large, close]);

  const reach = page ? [...new Set([...page.page.domains.connect, ...page.page.domains.resource])].map((x) => x.replace(/^\w+:\/\//, "")) : [];
  const asked = asks[0];
  const reply = (yes: boolean) => {
    asked.answer(yes);
    setAsks((q) => q.slice(1));
  };
  const problem = state.status === "ended" ? (state.problem === "failed" ? t("failed", { error: state.error ?? "" }) : state.problem === "stopped" ? t("stopped") : t("silent")) : null;

  return (
    <div
      ref={box}
      role="group"
      aria-label={title}
      className={`flex flex-col overflow-hidden rounded-xl border border-border bg-background ${large ? "fixed inset-2 z-50 shadow-(--shadow) sm:inset-8" : ""}`}
    >
      <div className="flex min-h-11 items-center gap-2 border-b border-border bg-surface py-1 pr-1 pl-3">
        <span className="min-w-0 flex-1 text-sm">
          <span className="block font-medium [overflow-wrap:anywhere]">{title}</span>
          <span className="block text-xs text-muted [overflow-wrap:anywhere]" title={reach.join("\n")}>
            {!page ? maker : reach.length ? t("reaches", { count: reach.length, first: reach[0] }) : t("reachesNothing")}
          </span>
        </span>
        {!hidden && shown && (
          <button type="button" onClick={() => setLarge(!large)} className={headerBtn}>
            {large ? t("smaller") : t("larger")}
          </button>
        )}
        {onDesktop && !large && (
          <button type="button" onClick={() => setHidden(!hidden)} aria-expanded={!hidden} className={headerBtn}>
            {hidden ? t("show") : t("hide")}
          </button>
        )}
        {large && (
          <button type="button" onClick={close} aria-label={t("close")} className={headerBtn}>
            <CloseIcon size={15} />
          </button>
        )}
      </div>
      {asked && (
        <div role="alertdialog" aria-label={t("asks", { server: by })} className="flex flex-col gap-2 border-b border-border px-3 py-2.5 text-sm">
          <p>{asked.kind === "link" ? t("askLink", { server: by }) : t("askMessage", { server: by })}</p>
          <p className="max-h-40 overflow-auto rounded-lg bg-surface px-3 py-2 text-[13px] break-words whitespace-pre-wrap">{asked.text}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => reply(false)} className="min-h-9 rounded-full px-3 text-muted hover:bg-hover hover:text-foreground">
              {t("no")}
            </button>
            <button type="button" onClick={() => reply(true)} className="min-h-9 rounded-full bg-accent px-4 font-medium text-accent-foreground">
              {asked.kind === "link" ? t("openLink") : t("send")}
            </button>
          </div>
        </div>
      )}
      {!onDesktop ? (
        <p className="px-3 py-3 text-sm text-muted">{t("onlyDesktop")}</p>
      ) : hidden ? null : problem ? (
        <div className="flex flex-wrap items-center gap-2 px-3 py-3 text-sm">
          <p role="status" className="min-w-0 flex-1 basis-48 break-words text-muted">
            {problem}
          </p>
          <button type="button" onClick={() => dispatch({ type: "retry" })} className="min-h-9 rounded-full border border-border px-3 hover:bg-hover">
            {again}
          </button>
        </div>
      ) : (
        <div className={`relative ${large ? "min-h-0 flex-1" : ""}`} style={large ? undefined : { height }}>
          {shown && (
            <iframe
              key={attempt}
              ref={frame}
              title={title}
              sandbox={APP_SANDBOX}
              allow=""
              referrerPolicy="no-referrer"
              srcDoc={appDocument(shown.page)}
              // The page is loaded once; loaded again, the frame isn't showing it any more.
              onLoad={() => ++loads.current > 1 && dispatch({ type: "problem", attempt, problem: "stopped" })}
              className="size-full bg-transparent"
            />
          )}
          {state.status !== "ready" && (
            <p role="status" className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted">
              <span className="animate-pulse">{t("loading")}</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
