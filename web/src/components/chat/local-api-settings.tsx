"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { CheckIcon, CopyIcon } from "@/components/ui/icons";
import { useLocalApi } from "@/hooks/use-local-api";
import { apiEnv, maskedKey } from "@/lib/models/local-api-status";
import { copyText } from "@/lib/secure-context";

import { LaunchToolsCard } from "./launch-tools-card";
import { input, Row, secondaryBtn, Switch } from "./settings-controls";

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
 * process keeps the key and checks every request. Under it, the coding tools `ngtr launch` starts through it.
 */
export function LocalApiSettings() {
  const t = useTranslations("localModels.api");
  const { api, failed, change, newKey } = useLocalApi();
  const [error, setError] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  // What the user is typing; null shows the saved value.
  const [portDraft, setPort] = useState<string | null>(null);
  const [originsDraft, setOrigins] = useState<string | null>(null);

  if (!api) return failed ? <p className="text-sm text-danger">{failed}</p> : null;
  const run = (work: Promise<void>) => {
    setError(null);
    void work.then(
      () => {
        setPort(null);
        setOrigins(null);
      },
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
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
  const masked = maskedKey(api.key);
  const env = apiEnv(api.url, api.key);
  const shownEnv = apiEnv(api.url, showKey ? api.key : masked);
  const portChanged = port.trim() !== String(api.port);
  const originsChanged = origins.trim() !== api.origins.join("\n");

  return (
    <>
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
          <Switch checked={api.on} onChange={(on) => run(change({ on }))} label={t("title")} />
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
                <button type="button" onClick={() => window.confirm(t("newKeyConfirm")) && run(newKey())} className={secondaryBtn}>
                  {t("newKey")}
                </button>
              </div>
            </Row>
            <Row title={t("setup")} hint={t("setupHint")} stack>
              <p className="text-xs text-muted">{t("openai")}</p>
              <Copyable value={env.openai} shown={shownEnv.openai} label={t("openai")} />
              <p className="text-xs text-muted">{t("anthropic")}</p>
              <Copyable value={env.anthropic} shown={shownEnv.anthropic} label={t("anthropic")} />
              <p className="text-xs leading-4 text-muted">{t("setupModels")}</p>
            </Row>
            <Row title={t("port")} hint={t("portHint")}>
              <div className="flex items-center gap-2">
                <input value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} aria-label={t("port")} inputMode="numeric" className={`${input} w-24!`} />
                {portChanged && (
                  <button type="button" onClick={() => run(change({ port: Number(port) }))} className={secondaryBtn}>
                    {t("save")}
                  </button>
                )}
              </div>
            </Row>
            <Row title={t("pages")} hint={t("pagesHint")} stack>
              <textarea value={origins} onChange={(e) => setOrigins(e.target.value)} aria-label={t("pages")} rows={2} placeholder={t("pagesPlaceholder")} className={`${input} font-mono text-[13px]`} autoComplete="off" spellCheck={false} />
              {originsChanged && (
                <button type="button" onClick={() => run(change({ origins: origins.split("\n") }))} className={`${secondaryBtn} self-start`}>
                  {t("save")}
                </button>
              )}
            </Row>
          </>
        )}
        {error && <p className="pb-4 text-sm text-danger">{error}</p>}
      </section>
      <LaunchToolsCard on={s.status === "on"} />
    </>
  );
}
