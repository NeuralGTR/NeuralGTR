"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { ConnectorTile } from "@/components/ui/brand-tile";
import { PlusIcon, TrashIcon } from "@/components/ui/icons";
import { useDesktopAccount } from "@/hooks/use-desktop-account";
import { loadMcpServers, placeMcp, saveMcpServers, signInMcp, type McpServerList, type McpServerView } from "@/lib/agent/sessions";
import type { ConnectorPlace } from "@/lib/connectors/account";
import { IDLE, busyName, keepInput, transition, withTarget, type ConnectEffect, type ConnectEvent, type ConnectState, type Target } from "@/lib/connectors/connect-machine";
import { CONNECTOR_CATEGORIES, CONNECTORS, connectorFor, findConnectors, type Connector, type ConnectorCategory } from "@/lib/connectors/directory";
import { DOWNLOAD_URL } from "@/lib/site";
import { forgetMcpTools } from "@/lib/tools/mcp-tools";

import { McpAppsSwitch, McpSignIn, parseSecrets } from "./mcp-settings";
import { Group, input, Row, secondaryBtn, Switch } from "./settings-controls";

const cleanError = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Tool)?Error: /, "");
const hostOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).host : "";
  } catch {
    return url ?? "";
  }
};

/**
 * Settings → Connectors (docs/product/connectors.md): apps the model can use, one click each. A connector is one of
 * your MCP servers, kept and run by the desktop app (signing in, encrypted tokens, asking before changes), so this
 * page is a friendlier view of the same list Settings → Code edits. Outside the desktop app it shows what there is and
 * how to get it.
 */
export function ConnectorsSettings({ desktop, inChats, setInChats }: { desktop: boolean; inChats: boolean; setInChats: (on: boolean) => void }) {
  const t = useTranslations("settings.connectors");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ConnectorCategory | "all">("all");
  const categoryLabel = (c: ConnectorCategory | "all") =>
    ({ all: t("categories.all"), work: t("categories.work"), code: t("categories.code"), docs: t("categories.docs"), business: t("categories.business"), files: t("categories.files"), search: t("categories.search") })[c];

  const filters = (
    <div className="flex flex-col gap-2 sm:flex-row">
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("searchPlaceholder")} aria-label={t("searchPlaceholder")} className={`${input} sm:flex-1`} />
      <select
        value={category}
        onChange={(e) => setCategory(e.target.value as ConnectorCategory | "all")}
        aria-label={t("category")}
        className="rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus:border-muted"
      >
        {(["all", ...CONNECTOR_CATEGORIES] as const).map((c) => (
          <option key={c} value={c}>
            {categoryLabel(c)}
          </option>
        ))}
      </select>
    </div>
  );
  const shown = findConnectors(query, category);

  if (!desktop)
    return (
      <Group title={t("directory")} hint={t("browserHint", { count: CONNECTORS.length })}>
        <div className="flex flex-col gap-3 py-4">
          {DOWNLOAD_URL && (
            <a href={DOWNLOAD_URL} target="_blank" rel="noreferrer" className={`${secondaryBtn} self-start`}>
              {t("getDesktop")}
            </a>
          )}
          {filters}
          <ul className="flex flex-col divide-y divide-border">
            {shown.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span className="flex items-center gap-3 text-sm">
                  <ConnectorTile id={c.id} size={28} />
                  {c.name}
                </span>
                <code className="text-xs text-muted">{t("ngtrCommand", { id: c.id })}</code>
              </li>
            ))}
          </ul>
        </div>
      </Group>
    );
  return <DesktopConnectors filters={filters} shown={shown} inChats={inChats} setInChats={setInChats} />;
}

function DesktopConnectors({ filters, shown, inChats, setInChats }: { filters: ReactNode; shown: Connector[]; inChats: boolean; setInChats: (on: boolean) => void }) {
  const t = useTranslations("settings.connectors");
  const [views, setViews] = useState<McpServerView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [state, setState] = useState<ConnectState>(IDLE);
  const [tokenFor, setTokenFor] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [custom, setCustom] = useState({ name: "", url: "", headers: "" });
  const stateRef = useRef(state);
  const targetRef = useRef<Target | null>(null);
  const viewsRef = useRef<McpServerView[]>([]);
  const live = useRef(true);
  const { account } = useDesktopAccount();
  // Kept in the account needs it signed in with sync on (Settings → Your data); the main process checks it too.
  const accountReady = account?.status === "signed-in" && account.features?.sync !== false;
  const [placing, setPlacing] = useState<string | null>(null);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const place = async (name: string, to: ConnectorPlace) => {
    setPlacing(name);
    setPlaceError(null);
    try {
      await placeMcp(name, to);
    } catch (e) {
      setPlaceError(cleanError(e));
    }
    await reload();
    setPlacing(null);
  };
  const placeLabel = (p: ConnectorPlace) => ({ device: t("places.device"), account: t("places.account"), "account-signin": t("places.accountSignin") })[p];

  const show = useCallback((l: McpServerList) => {
    viewsRef.current = l.user;
    setViews(l.user);
    setLoadError(l.userError);
  }, []);
  const reload = useCallback(async () => {
    try {
      const l = await loadMcpServers();
      if (live.current) show(l);
    } catch (e) {
      if (!live.current) return;
      setViews([]);
      setLoadError(cleanError(e));
    }
  }, [show]);

  useEffect(() => {
    live.current = true;
    loadMcpServers().then(
      (l) => live.current && show(l),
      (e: unknown) => {
        if (!live.current) return;
        setViews([]);
        setLoadError(cleanError(e));
      },
    );
    return () => {
      live.current = false;
    };
  }, [show]);

  // The driver (web/AGENTS.md#lifecycles-are-state-machines): events go through the pure transition, effects run here.
  const dispatch = (event: ConnectEvent) => {
    const r = transition(stateRef.current, event);
    stateRef.current = r.state;
    setState(r.state);
    for (const effect of r.effects) void run(effect, r.state.attempt);
  };
  const run = async (effect: ConnectEffect, attempt: number) => {
    try {
      if (effect.type === "save") {
        const target = targetRef.current!;
        const { servers, signIn } = withTarget(viewsRef.current, target);
        await saveMcpServers(servers);
        forgetMcpTools();
        await reload();
        // Connecting is asking to use it: chats offer connectors from the next message.
        if (!inChats) setInChats(true);
        dispatch({ type: "saved", attempt, signIn });
      } else if (effect.type === "signIn") {
        await signInMcp(effect.name);
        await reload();
        dispatch({ type: "done", attempt });
      } else {
        // Forget the sign-in first, so a later connector at the same address starts signed out.
        const v = viewsRef.current.find((s) => s.name === effect.name);
        if (v?.signedIn) await signInMcp(effect.name, undefined, true).catch(() => undefined);
        await saveMcpServers(viewsRef.current.filter((s) => s.name !== effect.name).map(keepInput));
        forgetMcpTools();
        await reload();
        dispatch({ type: "done", attempt });
      }
    } catch (e) {
      await reload();
      dispatch({ type: "failed", attempt, error: cleanError(e) });
    }
  };

  const connect = (target: Target, name: string) => {
    targetRef.current = target;
    dispatch({ type: "connect", name });
  };

  if (!views) return <p className="text-sm text-muted">{t("loading")}</p>;
  const busy = busyName(state);
  const working = state.status === "working";
  const remote = views.filter((v) => v.type === "http");
  const connected = new Set(remote.map((v) => connectorFor(v.url)?.id).filter(Boolean));
  const authLabel = (c: Connector) => (c.auth === "oauth" ? t("auth.oauth") : c.auth === "token" ? t("auth.token") : t("auth.none"));
  const stepLabel = state.status === "working" ? (state.step === "signingIn" ? t("finishSigningIn") : state.step === "removing" ? t("removing") : t("connecting")) : "";

  return (
    <div className="flex flex-col gap-6">
      <Group>
        <Row title={t("useInChats")} hint={t("useInChatsHint")}>
          <Switch checked={inChats} onChange={setInChats} label={t("useInChats")} />
        </Row>
        <McpAppsSwitch />
        <Row title={t("yours")} hint={remote.length ? (accountReady ? t("yoursHintAccount") : t("yoursHint")) : t("noneYet")} stack>
          {loadError && <p className="text-sm text-danger">{t("fileError", { error: loadError })}</p>}
          {placeError && (
            <p role="alert" className="text-sm text-danger">
              {placeError}
            </p>
          )}
          {remote.length > 0 && (
            <ul className="flex flex-col divide-y divide-border">
              {remote.map((v) => (
                <li key={v.name} className="flex flex-col gap-1 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <ConnectorTile id={connectorFor(v.url)?.id ?? ""} size={32} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{connectorFor(v.url)?.name ?? v.name}</p>
                      <p className="truncate text-xs text-muted">{hostOf(v.url)}</p>
                    </div>
                    {busy === v.name ? (
                      <span className="text-xs text-muted">{stepLabel}</span>
                    ) : (
                      <button
                        type="button"
                        disabled={working}
                        onClick={() => dispatch({ type: "remove", name: v.name })}
                        aria-label={t("remove", { name: v.name })}
                        className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-danger disabled:opacity-50"
                      >
                        <TrashIcon size={15} />
                      </button>
                    )}
                  </div>
                  {accountReady && (
                    <label className="flex flex-wrap items-center gap-2 pl-11 text-xs text-muted">
                      {t("keptIn")}
                      <select
                        value={v.place ?? "device"}
                        disabled={working || placing !== null}
                        onChange={(e) => void place(v.name, e.target.value as ConnectorPlace)}
                        aria-label={t("keptInFor", { name: connectorFor(v.url)?.name ?? v.name })}
                        className="min-h-9 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-muted disabled:opacity-50"
                      >
                        {(["device", "account", "account-signin"] as const).map((p) => (
                          <option key={p} value={p}>
                            {placeLabel(p)}
                          </option>
                        ))}
                      </select>
                      {placing === v.name && <span>{t("saving")}</span>}
                    </label>
                  )}
                  {/* A token or public connector has nothing to sign in to; a custom one might use OAuth. */}
                  {(connectorFor(v.url)?.auth ?? "oauth") === "oauth" && <McpSignIn server={v} onDone={() => void reload()} />}
                </li>
              ))}
            </ul>
          )}
        </Row>
      </Group>

      {state.status === "failed" && (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-danger">
          {t("failed", { name: state.name, error: state.error })}
          <button type="button" className="underline" onClick={() => dispatch({ type: "dismiss" })}>
            {t("dismiss")}
          </button>
        </p>
      )}

      <Group title={t("directory")} hint={t("directoryHint")}>
        <div className="flex flex-col gap-3 py-4">
          {filters}
          {shown.length === 0 && <p className="text-sm text-muted">{t("nothingFound")}</p>}
          <ul className="flex flex-col divide-y divide-border">
            {shown.map((c) => (
              <li key={c.id} className="flex flex-col gap-2 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <ConnectorTile id={c.id} size={32} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{c.name}</p>
                    <p className="text-xs text-muted">{authLabel(c)}</p>
                  </div>
                  {busy === c.id ? (
                    <span className="shrink-0 text-xs text-muted">{stepLabel}</span>
                  ) : connected.has(c.id) ? (
                    <span className="shrink-0 text-xs text-muted">{t("connected")}</span>
                  ) : (
                    <button
                      type="button"
                      disabled={working}
                      onClick={() => (c.auth === "token" ? (setTokenFor(tokenFor === c.id ? null : c.id), setToken("")) : connect({ kind: "connector", connector: c, token: "" }, c.id))}
                      className={`${secondaryBtn} shrink-0 disabled:opacity-50`}
                    >
                      {t("connect")}
                    </button>
                  )}
                </div>
                {tokenFor === c.id && c.token && (
                  <form
                    className="flex flex-col gap-2 sm:flex-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!token.trim() || working) return;
                      setTokenFor(null);
                      connect({ kind: "connector", connector: c, token }, c.id);
                    }}
                  >
                    <input
                      type="password"
                      autoComplete="off"
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                      placeholder={t("pasteToken", { name: c.name })}
                      aria-label={t("pasteToken", { name: c.name })}
                      className={`${input} sm:flex-1`}
                    />
                    <div className="flex items-center gap-2">
                      <a href={c.token.url} target="_blank" rel="noreferrer" className="text-xs text-muted underline hover:text-foreground">
                        {t("makeToken")}
                      </a>
                      <button type="submit" disabled={!token.trim() || working} className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50">
                        {t("connect")}
                      </button>
                    </div>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </div>
      </Group>

      <Group title={t("custom")} hint={t("customHint")}>
        <form
          className="flex flex-col gap-2 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            const name = custom.name.trim();
            const url = custom.url.trim();
            if (!name || !url || working) return;
            const headers = Object.fromEntries(Object.entries(parseSecrets(custom.headers, true)).filter((x): x is [string, string] => x[1] !== null));
            connect({ kind: "custom", name, url, headers }, name);
            setCustom({ name: "", url: "", headers: "" });
          }}
        >
          <input
            value={custom.name}
            onChange={(e) => setCustom({ ...custom, name: e.target.value.replace(/[^A-Za-z0-9_-]/g, "") })}
            placeholder={t("customName")}
            aria-label={t("customName")}
            className={input}
          />
          <input value={custom.url} onChange={(e) => setCustom({ ...custom, url: e.target.value })} inputMode="url" placeholder={t("customUrlPlaceholder")} aria-label={t("customUrl")} className={`${input} font-mono text-[13px]`} />
          <textarea
            value={custom.headers}
            onChange={(e) => setCustom({ ...custom, headers: e.target.value })}
            rows={2}
            placeholder={t("customHeaders")}
            aria-label={t("customHeaders")}
            className={`${input} resize-y font-mono text-[13px]`}
          />
          <button type="submit" disabled={working || !custom.name.trim() || !custom.url.trim()} className={`${secondaryBtn} flex items-center gap-1.5 self-start disabled:opacity-50`}>
            <PlusIcon size={15} /> {t("addCustom")}
          </button>
        </form>
      </Group>
    </div>
  );
}
