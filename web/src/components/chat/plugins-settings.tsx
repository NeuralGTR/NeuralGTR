"use client";

import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { useState } from "react";

import { pluginAdds, pluginSource } from "@/lib/agent/plugin-words";
import type { PluginInfo } from "@/lib/agent/plugins";
import { useDesktopBridge } from "@/lib/desktop/desktop-bridge";
import { installPlugin, newestPlugin, removePlugin, updatePlugin, usePlugins } from "@/lib/desktop/plugins-client";

import { Row, input, secondaryBtn } from "./settings-controls";

const PluginPanel = dynamic(() => import("./plugin-panel").then((m) => m.PluginPanel), { ssr: false });

/** What is going on, one thing at a time; `id` is the plugin's, or "new" for the box above the list. */
type Status =
  | { status: "idle" }
  | { status: "working"; id: string; what: "install" | "check" | "update" | "remove" }
  | { status: "note" | "error"; id: string; text: string };

/** What the box takes, by example: names and an address, the same in every language. */
const EXAMPLE = "@team/plugin, owner/repo, https://…";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (\w*)Error: /, "");
const small = "flex min-h-9 items-center rounded-full border border-border px-3 text-xs whitespace-nowrap hover:bg-hover disabled:opacity-50";

/**
 * Settings → Code → Plugins (docs/product/code.md#plugins): installing one from npm or a git repository, and your plugins
 * (~/.neuralgtr/plugins) with where each is from, what it adds, whether it is on, and its panels for Settings. Turning on,
 * installing, updating and removing are asked in the app's own dialog. A project's plugins are asked about when a session
 * in that project starts, and listed in its Inspector.
 */
export function PluginsSettings() {
  const t = useTranslations("settings.plugins");
  const desktop = useDesktopBridge();
  const { plugins, approve, forget } = usePlugins();
  const [source, setSource] = useState("");
  const [s, setS] = useState<Status>({ status: "idle" });
  /** The newer versions found, by plugin. */
  const [newer, setNewer] = useState<Record<string, string>>({});
  const state = (p: PluginInfo) => (p.error ? t("status.error", { error: p.error }) : p.approved ? t("status.on") : t("status.off"));
  const waiting = plugins?.some((p) => !p.approved && !p.error);
  const busy = s.status === "working";
  const doing = (id: string, what: string) => s.status === "working" && s.id === id && s.what === what;

  const act = async (id: string, what: "install" | "check" | "update" | "remove", work: () => Promise<string>) => {
    if (busy) return;
    setS({ status: "working", id, what });
    try {
      const text = await work();
      setS(text ? { status: "note", id, text } : { status: "idle" });
    } catch (e) {
      setS({ status: "error", id, text: message(e) });
    }
  };
  const check = (p: PluginInfo) =>
    act(p.id, "check", async () => {
      const found = await newestPlugin(p.id);
      if (found) setNewer((n) => ({ ...n, [p.id]: found }));
      return found ? "" : t("newest", { name: p.name });
    });
  const update = (p: PluginInfo) =>
    act(p.id, "update", async () => {
      if (!(await updatePlugin(p.id))) return t("notUpdated", { name: p.name });
      setNewer((n) => Object.fromEntries(Object.entries(n).filter(([id]) => id !== p.id)));
      return t("updated", { name: p.name });
    });
  // What is said about a plugin that is gone belongs over the list.
  const remove = (p: PluginInfo) => act(p.id, "remove", async () => ((await removePlugin(p.id)) ? t("removed", { name: p.name }) : ""));
  const said = s.status === "note" || s.status === "error" ? s : null;
  const line = (id: string) =>
    said?.id === id && (
      <p role="status" className={`text-xs break-words whitespace-pre-line ${said.status === "error" ? "text-danger" : "text-muted"}`}>
        {said.text}
      </p>
    );

  return (
    <Row title={t("plugins")} hint={t("foldersInNeuralgtrPlugins")} stack>
      {desktop && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!source.trim()) return;
            void act("new", "install", async () => {
              if (!(await installPlugin(source))) return t("notInstalled");
              setSource("");
              return t("installed");
            });
          }}
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder={EXAMPLE}
              aria-label={t("from")}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className={`${input} min-w-0 flex-1 font-mono text-[13px]`}
            />
            <button type="submit" disabled={busy || !source.trim()} className={`${secondaryBtn} min-h-11 disabled:opacity-50`}>
              {doing("new", "install") ? t("fetching") : t("install")}
            </button>
          </div>
          {line("new") || <p className="text-xs text-muted">{t("installHint")}</p>}
        </form>
      )}
      {said && said.id !== "new" && !plugins?.some((p) => p.id === said.id) && line(said.id)}
      {!plugins ? (
        <p role="status" className="text-sm text-muted">
          {t("loading")}
        </p>
      ) : !plugins.length ? (
        <p className="text-sm text-muted">{t("noPluginsYet")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
          {plugins.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 px-3 py-3 text-sm">
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="flex min-w-0 items-baseline gap-1.5">
                  <span className="truncate font-medium">{p.name}</span>
                  {p.version && <span className="shrink-0 text-muted">{p.version}</span>}
                  <span className={`ml-auto shrink-0 text-xs ${p.approved ? "font-medium" : "text-muted"}`}>{p.error ? "" : state(p)}</span>
                </p>
                {p.error ? <p className="text-xs break-words text-danger">{state(p)}</p> : p.description && <p className="text-[13px] leading-5 break-words text-muted">{p.description}</p>}
                {pluginAdds(p) && <p className="text-xs break-words text-muted">{pluginAdds(p)}</p>}
                <p className="text-xs break-words text-muted" title={pluginSource(p).full}>
                  {pluginSource(p).text}
                </p>
              </div>
              {(p.approved || p.source) && (
                <div className="flex flex-wrap gap-2">
                  {p.source &&
                    (newer[p.id] ? (
                      <button type="button" disabled={busy} onClick={() => void update(p)} className={`${small} border-accent font-medium`}>
                        {doing(p.id, "update") ? t("updating") : t("updateTo", { version: p.source.kind === "git" ? newer[p.id].slice(0, 7) : newer[p.id] })}
                      </button>
                    ) : (
                      <button type="button" disabled={busy} onClick={() => void check(p)} className={small}>
                        {doing(p.id, "check") ? t("checking") : t("check")}
                      </button>
                    ))}
                  {p.approved && (
                    <button type="button" disabled={busy} onClick={() => void forget(p.id)} className={small}>
                      {t("turnOff")}
                    </button>
                  )}
                  {p.source && (
                    <button type="button" disabled={busy} onClick={() => void remove(p)} className={`${small} text-danger`}>
                      {t("remove")}
                    </button>
                  )}
                </div>
              )}
              {line(p.id)}
              {(p.slots ?? []).map((sl) => sl.slot === "panel" && sl.place === "settings" && <PluginPanel key={sl.id} at={{ plugin: p.id, panel: sl.id }} title={sl.title} plugin={p.name} />)}
            </li>
          ))}
        </ul>
      )}
      {waiting && (
        <button type="button" onClick={() => void approve()} className={`${secondaryBtn} self-start`}>
          {t("reviewAndTurnOn")}
        </button>
      )}
    </Row>
  );
}
