"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { CheckIcon, CopyIcon } from "@/components/ui/icons";
import { desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { copyText } from "@/lib/secure-context";

import { input, Row, secondaryBtn, Switch } from "./settings-controls";

/** As the main process reports it (desktop/src/local-models.ts `apiStatus`, desktop/src/local-api-rules.ts). */
interface ApiStatus {
  state: { status: "off" } | { status: "starting" | "on"; port: number } | { status: "failed"; port: number; error: "in-use" | "other"; detail: string };
  on: boolean;
  port: number;
  key: string;
  origins: string[];
  url: string;
  keychain: boolean;
}

/** Commands, not words: the same in every language. */
const LAUNCH_COMMANDS = ["ngtr launch claude", "ngtr launch --list"];

/** A value with a Copy button that says it copied. */
function Copyable({ value, shown, label }: { value: string; shown?: string; label: string }) {
  const t = useTranslations("localModels.api");
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-hover/40 py-1 pr-1 pl-3">
      <code className="min-w-0 flex-1 overflow-x-auto font-mono text-[13px] whitespace-pre">{shown ?? value}</code>
      <button
        type="button"
        onClick={() =>
          void copyText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
        aria-label={t("copy", { what: label })}
        title={t("copy", { what: label })}
        className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground"
      >
        {copied ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
      </button>
    </div>
  );
}

/**
 * Settings → Models → For other apps, in NeuralGTR Desktop (docs/product/local-models.md#a-local-api-for-other-apps): the
 * local API that lets editors and coding tools on this computer use the local models. Off until turned on; the main
 * process keeps the key and checks every request.
 */
export function LocalApiSettings() {
  const t = useTranslations("localModels.api");
  const [api, setApi] = useState<ApiStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  // What the user is typing; null shows the saved value.
  const [portDraft, setPort] = useState<string | null>(null);
  const [originsDraft, setOrigins] = useState<string | null>(null);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  useEffect(() => {
    const read = () => void desktopCall<ApiStatus>("local-api:status").then(setApi, fail);
    read();
    return onDesktopEvent("local-api:changed", read);
  }, []);

  if (!api) return error ? <p className="text-sm text-danger">{error}</p> : null;
  const call = (channel: string, arg?: unknown) => {
    setError(null);
    void desktopCall<ApiStatus>(channel, arg).then((next) => {
      setApi(next);
      setPort(null);
      setOrigins(null);
    }, fail);
  };
  const port = portDraft ?? String(api.port);
  const origins = originsDraft ?? api.origins.join("\n");
  const s = api.state;
  const note =
    s.status === "on"
      ? t("state.on", { url: api.url })
      : s.status === "starting"
        ? t("state.starting")
        : s.status === "failed"
          ? s.error === "in-use"
            ? t("state.inUse", { port: String(s.port) })
            : t("state.failed", { error: s.detail })
          : t("state.off");
  const base = api.url.replace(/\/v1$/, "");
  const masked = `${api.key.slice(0, 15)}${"•".repeat(16)}`;
  const portChanged = port.trim() !== String(api.port);
  const originsChanged = origins.trim() !== api.origins.join("\n");

  return (
    <section className="rounded-2xl border border-border bg-background px-4 sm:px-5">
      <Row
        title={t("title")}
        hint={
          <>
            {t("hint")}
            {api.on && <span className={`mt-1 block ${s.status === "failed" ? "text-danger" : ""}`}>{note}</span>}
          </>
        }
      >
        <Switch checked={api.on} onChange={(on) => call("local-api:set", { on })} label={t("title")} />
      </Row>
      {!api.keychain && <p className="pb-3 text-xs text-muted">{t("keychain")}</p>}
      {api.on && (
        <>
          <Row title={t("address")} hint={t("addressHint")} stack>
            <Copyable value={api.url} label={t("address")} />
          </Row>
          <Row title={t("key")} hint={t("keyHint")} stack>
            <Copyable value={api.key} shown={showKey ? api.key : masked} label={t("key")} />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setShowKey((v) => !v)} className={secondaryBtn}>
                {showKey ? t("hideKey") : t("showKey")}
              </button>
              <button type="button" onClick={() => window.confirm(t("newKeyConfirm")) && call("local-api:new-key")} className={secondaryBtn}>
                {t("newKey")}
              </button>
            </div>
          </Row>
          <Row title={t("setup")} hint={t("setupHint")} stack>
            <p className="text-xs text-muted">{t("openai")}</p>
            <Copyable value={`OPENAI_BASE_URL=${api.url}\nOPENAI_API_KEY=${api.key}`} shown={`OPENAI_BASE_URL=${api.url}\nOPENAI_API_KEY=${showKey ? api.key : masked}`} label={t("openai")} />
            <p className="text-xs text-muted">{t("anthropic")}</p>
            <Copyable value={`ANTHROPIC_BASE_URL=${base}\nANTHROPIC_API_KEY=${api.key}`} shown={`ANTHROPIC_BASE_URL=${base}\nANTHROPIC_API_KEY=${showKey ? api.key : masked}`} label={t("anthropic")} />
            <p className="text-xs leading-4 text-muted">{t("setupModels")}</p>
          </Row>
          <Row title={t("launch")} hint={t("launchHint")} stack>
            {/* The tools are listed by ngtr itself (desktop/cli/launch-tools.ts); one is shown as the example. */}
            {LAUNCH_COMMANDS.map((c) => (
              <Copyable key={c} value={c} label={c} />
            ))}
          </Row>
          <Row title={t("port")} hint={t("portHint")}>
            <div className="flex items-center gap-2">
              <input value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} aria-label={t("port")} inputMode="numeric" className={`${input} w-24`} />
              {portChanged && (
                <button type="button" onClick={() => call("local-api:set", { port: Number(port) })} className={secondaryBtn}>
                  {t("save")}
                </button>
              )}
            </div>
          </Row>
          <Row title={t("pages")} hint={t("pagesHint")} stack>
            <textarea value={origins} onChange={(e) => setOrigins(e.target.value)} aria-label={t("pages")} rows={2} placeholder={t("pagesPlaceholder")} className={`${input} font-mono text-[13px]`} autoComplete="off" spellCheck={false} />
            {originsChanged && (
              <button type="button" onClick={() => call("local-api:set", { origins: origins.split("\n") })} className={`${secondaryBtn} self-start`}>
                {t("save")}
              </button>
            )}
          </Row>
        </>
      )}
      {error && <p className="pb-4 text-sm text-danger">{error}</p>}
    </section>
  );
}
