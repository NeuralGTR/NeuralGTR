"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { PlusIcon, TrashIcon } from "@/components/ui/icons";
import { loadMcpServers, saveMcpServers, signInMcp, type McpServerInput, type McpServerView } from "@/lib/agent/sessions";
import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { forgetMcpTools } from "@/lib/tools/mcp-tools";

import { input, Row as SettingRow, secondaryBtn, Switch } from "./settings-controls";

/**
 * One row of the editor. `secrets` holds env (local) or header (remote) lines: `KEY=value` sets a value, a bare
 * `KEY` keeps the one already stored (the desktop app never sends stored values back).
 */
type Row = { name: string; type: "stdio" | "http"; command: string; args: string; url: string; secrets: string };

const toRow = (s: McpServerView): Row => ({
  name: s.name,
  type: s.type,
  command: s.command ?? "",
  args: (s.args ?? []).map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a)).join(" "),
  url: s.url ?? "",
  secrets: (s.type === "stdio" ? s.envKeys : s.headerKeys).join("\n"),
});

/** Splits an args line on spaces, keeping "quoted parts" together. */
export function splitArgs(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, "$1") : m[2]);
  return out;
}

/** `KEY=value` lines to values; a bare `KEY` is null (keep the stored value). Header lines may use `Key: value`. */
export function parseSecrets(text: string, headers: boolean): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = (headers ? /^([^=:\s]+)\s*[:=]\s*(.*)$/ : /^([^=\s]+)=(.*)$/).exec(line);
    if (m) out[m[1]] = m[2];
    else out[line] = null;
  }
  return out;
}

const toInput = (r: Row): McpServerInput =>
  r.type === "stdio"
    ? { name: r.name.trim(), type: "stdio", command: r.command.trim(), args: splitArgs(r.args), env: parseSecrets(r.secrets, false) }
    : { name: r.name.trim(), type: "http", url: r.url.trim(), headers: parseSecrets(r.secrets, true) };

const EXAMPLES: { id: "local" | "remote"; row: Row }[] = [
  { id: "local", row: { name: "filesystem", type: "stdio", command: "npx", args: "-y @modelcontextprotocol/server-filesystem .", url: "", secrets: "" } },
  { id: "remote", row: { name: "remote", type: "http", command: "", args: "", url: "https://example.com/mcp", secrets: "Authorization: Bearer YOUR_TOKEN" } },
];

type SignIn = { status: "idle" } | { status: "waiting" } | { status: "failed"; error: string };

/**
 * Sign in or out of a remote server (docs/product/code.md#signing-in-to-mcp-servers): the browser opens the
 * server's own sign-in page, and the desktop app keeps the token. `onDone` reloads the list.
 */
export function McpSignIn({ server, projectId, onDone, className = "" }: { server: McpServerView; projectId?: string; onDone: () => void; className?: string }) {
  const t = useTranslations("settings.mcp");
  const [state, setState] = useState<SignIn>({ status: "idle" });
  if (server.type !== "http") return null;
  const run = async (out: boolean) => {
    if (state.status === "waiting") return;
    setState({ status: "waiting" });
    try {
      await signInMcp(server.name, projectId, out);
      setState({ status: "idle" });
      onDone();
    } catch (e) {
      setState({ status: "failed", error: (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Tool)?Error: /, "") });
    }
  };
  const link = "underline hover:text-foreground disabled:opacity-50";
  return (
    <span className={`flex flex-wrap items-center gap-x-2 text-xs text-muted ${className}`}>
      {state.status === "waiting" ? (
        <span>{t("finishSigningInIn")}</span>
      ) : server.signedIn ? (
        <>
          <span>{t("signedIn")}</span>
          <button type="button" className={link} onClick={() => void run(true)}>
            {t("signOut")}
          </button>
        </>
      ) : (
        <>
          {server.needsSignIn && <span className="text-danger">{t("needsYouToSign")}</span>}
          <button type="button" className={link} onClick={() => void run(false)}>
            {t("signIn")}{server.needsSignIn ? "" : t("ifTheServerUses")}
          </button>
        </>
      )}
      {state.status === "failed" && <span className="basis-full text-danger">{state.error}</span>}
    </span>
  );
}

/**
 * Whether servers may show pages of their own (docs/product/code.md#mcp-apps): off until turned on, for chats and Code,
 * kept by the desktop app. In Settings → Code and Settings → Connectors.
 */
export function McpAppsSwitch() {
  const t = useTranslations("settings.mcp");
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const call = (arg: { on?: boolean }) =>
    desktopCall<{ on: boolean }>("code:mcp-apps", arg).then(
      (r) => {
        setOn(r.on);
        setError(null);
      },
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  useEffect(() => void call({}), []);
  const change = (v: boolean) =>
    void call({ on: v }).then(() => {
      // The servers were closed: chats list their tools again on the next message.
      forgetMcpTools();
    });
  return (
    <SettingRow title={t("apps")} hint={error ? <span className="text-danger">{error}</span> : t("appsHint")}>
      {on !== null && <Switch checked={on} onChange={change} label={t("apps")} />}
    </SettingRow>
  );
}

/**
 * Your MCP servers in Settings → Code (docs/product/code.md#mcp-servers): used in every project. The desktop
 * app keeps them in its data folder with env and header values encrypted, and starts local ones in the sandbox.
 */
export function McpEditor() {
  const t = useTranslations("settings.mcp");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [views, setViews] = useState<McpServerView[]>([]);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    void loadMcpServers().then(
      (l) => {
        if (!live) return;
        setViews(l.user);
        if (reload) return;
        const r = l.user.map(toRow);
        setRows(r);
        setSaved(JSON.stringify(r));
        if (l.userError) setError(t("fileError", { error: l.userError }));
      },
      (e: unknown) => live && (setRows([]), setError(e instanceof Error ? e.message : String(e))),
    );
    return () => {
      live = false;
    };
  }, [reload, t]);

  if (!rows) return <p className="text-sm text-muted">{t("loading")}</p>;
  const dirty = JSON.stringify(rows) !== saved;
  const change = (i: number, c: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...c } : r)));
  const save = async () => {
    setError(null);
    setNote(null);
    try {
      const back = (await saveMcpServers(rows.filter((r) => r.name.trim()).map(toInput))).map(toRow);
      // Chats list the servers again on their next message (lib/tools/mcp-tools.ts).
      forgetMcpTools();
      setRows(back);
      setSaved(JSON.stringify(back));
      setReload((n) => n + 1);
      setNote(t("savedNote"));
    } catch (e) {
      setError((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Tool)?Error: /, ""));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {rows.length === 0 && <p className="text-sm text-muted">{t("noneYetAddOne")}</p>}
      {rows.map((r, i) => (
        <div key={i} className="flex flex-col gap-2 rounded-xl border border-border p-3">
          <div className="flex items-center gap-2">
            <input
              value={r.name}
              onChange={(e) => change(i, { name: e.target.value.replace(/[^A-Za-z0-9_-]/g, "") })}
              placeholder={t("nameEGGithub")}
              aria-label={t("mcpServerName", { n: i + 1 })}
              className={`${input} min-w-0 flex-1`}
            />
            <select
              value={r.type}
              onChange={(e) => change(i, { type: e.target.value as Row["type"], secrets: "" })}
              aria-label={t("mcpServerKind", { n: i + 1 })}
              className="shrink-0 rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus:border-muted"
            >
              <option value="stdio">{t("localProgram")}</option>
              <option value="http">{t("remoteUrl")}</option>
            </select>
            <button
              type="button"
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
              aria-label={t("removeMcpServer", { n: i + 1 })}
              className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-danger"
            >
              <TrashIcon size={15} />
            </button>
          </div>
          {r.type === "stdio" ? (
            <>
              <input
                value={r.command}
                onChange={(e) => change(i, { command: e.target.value })}
                placeholder={t("commandEGNpx")}
                aria-label={t("mcpServerCommand", { n: i + 1 })}
                className={`${input} font-mono text-[13px]`}
              />
              <input
                value={r.args}
                onChange={(e) => change(i, { args: e.target.value })}
                placeholder={t("argumentsEGY")}
                aria-label={t("mcpServerArguments", { n: i + 1 })}
                className={`${input} font-mono text-[13px]`}
              />
            </>
          ) : (
            <input
              value={r.url}
              onChange={(e) => change(i, { url: e.target.value })}
              inputMode="url"
              placeholder={t("httpsExampleComMcp")}
              aria-label={t("mcpServerUrl", { n: i + 1 })}
              className={`${input} font-mono text-[13px]`}
            />
          )}
          {r.type === "http" &&
            (() => {
              // Only a saved server can sign in: the desktop app reads its address from what is saved.
              const v = views.find((x) => x.name === r.name && x.url === r.url.trim());
              return v ? <McpSignIn server={v} onDone={() => setReload((n) => n + 1)} /> : null;
            })()}
          <textarea
            value={r.secrets}
            onChange={(e) => change(i, { secrets: e.target.value })}
            rows={2}
            placeholder={r.type === "stdio" ? t("environmentOnePerLine") : t("headersOnePerLine")}
            aria-label={t("mcpServer", { n: i + 1, kind: r.type })}
            className={`${input} resize-y font-mono text-[13px]`}
          />
          <p className="text-xs text-muted">
            {t("valuesAreEncryptedWith")}
          </p>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setRows([...rows, { name: "", type: "stdio", command: "", args: "", url: "", secrets: "" }])}
          className={`${secondaryBtn} flex items-center gap-1.5`}
        >
          <PlusIcon size={15} /> {t("addServer")}
        </button>
        {EXAMPLES.map((ex) => (
          <button key={ex.id} type="button" onClick={() => setRows([...rows, ex.row])} className={secondaryBtn}>
            {ex.id === "local" ? t("examples.local") : t("examples.remote")}
          </button>
        ))}
        {dirty && (
          <button type="button" onClick={() => void save()} className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground">
            {t("saveServers")}
          </button>
        )}
      </div>
      {(error || note) && (
        <p role="status" className={`text-sm ${error ? "text-danger" : "text-muted"}`}>
          {error ?? note}
        </p>
      )}
    </div>
  );
}
