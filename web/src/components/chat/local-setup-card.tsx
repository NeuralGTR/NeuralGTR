"use client";

import { useTranslations } from "next-intl";

import { BrandTile } from "@/components/ui/brand-tile";
import { CheckIcon, DownloadIcon } from "@/components/ui/icons";
import { useLocalSetup } from "@/hooks/use-local-setup";
import type { LocalStatus } from "@/lib/models/local-models";
import { makerFromName } from "@/lib/models/model-strengths";

import { gbOf, getBtn, ModelFacts } from "./local-models-settings";

const quietBtn = "flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-border px-3.5 text-sm transition-colors hover:bg-hover disabled:opacity-40";

/**
 * The best setup for this computer, in one click (docs/product/local-models.md#best-setup-for-this-computer): with no
 * model yet, the best recommended one that fits; later, a newer recommended one that beats every model here. **Set it
 * up** gets the faster GPU engine first when this computer would get one, then downloads the model, starts it and checks
 * its speed, so the user sees what it does here without doing any of it by hand.
 */
export function LocalSetupCard({ status, disabled }: { status: LocalStatus; disabled: boolean }) {
  const t = useTranslations("localModels.setup");
  const { state, plan, run, notNow, dismiss } = useLocalSetup(status);

  if (state.status === "done")
    return (
      <div role="status" className="flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-500/40 px-4 py-3">
        <CheckIcon size={16} className="text-emerald-600" />
        <p className="min-w-0 flex-1 text-sm leading-5">
          {state.speed ? t("done", { name: state.model.name, read: state.speed.read, write: state.speed.write }) : t("doneNoSpeed", { name: state.model.name })}
        </p>
        <button type="button" onClick={dismiss} className={quietBtn}>
          {t("close")}
        </button>
      </div>
    );

  const shown = state.status === "working" || state.status === "failed" ? { model: state.model, engine: state.status === "working" ? state.engine : null, kind: plan?.kind ?? "first" } : plan;
  if (!shown) return null;
  const { model } = shown;

  return (
    <div className="flex flex-col gap-2.5 rounded-2xl border border-foreground/30 px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <BrandTile maker={makerFromName(model.repo)} name={model.name} />
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
          <p className="text-sm font-semibold">{shown.kind === "better" ? t("betterTitle") : t("firstTitle")}</p>
          <p className="text-sm leading-5">
            {shown.engine ? t("pickWithEngine", { name: model.name, quant: model.quant, size: gbOf(model.size), engine: shown.engine }) : t("pick", { name: model.name, quant: model.quant, size: gbOf(model.size) })}
          </p>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            <ModelFacts suggestion={model} />
          </p>
          <p className="text-xs leading-4 text-muted">{shown.kind === "better" ? t("betterHint") : t("firstHint")}</p>
        </div>
        {state.status !== "working" && plan && (
          <div className="flex shrink-0 gap-2">
            {plan.kind === "better" && (
              <button type="button" onClick={notNow} className={quietBtn}>
                {t("notNow")}
              </button>
            )}
            <button type="button" disabled={disabled} onClick={() => void run()} className={getBtn}>
              <DownloadIcon size={14} /> {state.status === "failed" ? t("tryAgain") : t("setUp")}
            </button>
          </div>
        )}
      </div>
      {state.status === "working" && (
        <p className="shimmer-text text-xs text-muted" aria-live="polite">
          {state.step === "engine"
            ? t("steps.engine", { engine: state.engine ?? "" })
            : state.step === "download"
              ? t("steps.download", { name: model.name })
              : state.step === "start"
                ? t("steps.start", { name: model.name })
                : t("steps.speed")}
        </p>
      )}
      {state.status === "failed" && <p className="text-xs leading-4 text-danger">{t("failed", { error: state.error })}</p>}
    </div>
  );
}
