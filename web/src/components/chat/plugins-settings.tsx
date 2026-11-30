"use client";

import { useTranslations } from "next-intl";
import type { PluginInfo } from "@/lib/agent/plugins";
import { usePlugins } from "@/lib/desktop/plugins-client";

import { Row, secondaryBtn } from "./settings-controls";


/**
 * Settings → Code → Plugins (docs/product/desktop.md#plugins): your plugins (~/.neuralgtr/plugins), whether each is
 * on, and the buttons to turn new ones on (asked in the app's own dialog) or one off again. A project's plugins are
 * asked about when a session in that project starts, and listed in its Inspector.
 */
export function PluginsSettings() {
  const t = useTranslations("settings.plugins");
  const status = (p: PluginInfo) => (p.error ? t("status.error", { error: p.error }) : p.approved ? t("status.on") : t("status.off"));
  const { plugins, approve, forget } = usePlugins();
  const waiting = plugins?.some((p) => !p.approved && !p.error);
  return (
    <Row
      title={t("plugins")}
      hint={t("foldersInNeuralgtrPlugins")}
      stack
    >
      {!plugins ? (
        <p className="text-sm text-muted">{t("loading")}</p>
      ) : !plugins.length ? (
        <p className="text-sm text-muted">{t("noPluginsYet")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
          {plugins.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">
                  {p.name}
                  {p.version && <span className="ml-1.5 font-normal text-muted">{p.version}</span>}
                </p>
                <p className={`text-xs ${p.error ? "text-danger" : "text-muted"}`}>{p.description && !p.error ? `${p.description} · ${status(p)}` : status(p)}</p>
              </div>
              {p.approved && (
                <button type="button" onClick={() => void forget(p.id)} className={secondaryBtn}>
                  {t("turnOff")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {waiting && (
        <button type="button" onClick={() => void approve()} className={`${secondaryBtn} mt-2 self-start`}>
          {t("reviewAndTurnOn")}
        </button>
      )}
    </Row>
  );
}
