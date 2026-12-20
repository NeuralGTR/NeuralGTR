"use client";

import { useTranslations } from "next-intl";
import { useReducer, useRef, useState } from "react";

import { BrandTile } from "@/components/ui/brand-tile";
import { CheckIcon, DownloadIcon } from "@/components/ui/icons";
import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { startLocalModel, type LocalStatus } from "@/lib/models/local-models";
import { SETUP_IDLE, setupPlan, transition, type SetupPlan } from "@/lib/models/local-setup-machine";
import { makerFromName } from "@/lib/models/model-strengths";

import { gbOf, getBtn, ModelFacts } from "./local-models-settings";

/** Better models the user said Not now to, by repository, kept in this browser. */
const DISMISSED_KEY = "neuralgtr-local-setup-dismissed";
function readDismissed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const quietBtn = "flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-border px-3.5 text-sm transition-colors hover:bg-hover disabled:opacity-40";

/**
 * The best setup for this computer, in one click (docs/product/local-models.md#best-setup-for-this-computer): with no
 * model yet, the best recommended one that fits; later, a newer recommended one that beats every model here. **Set it
 * up** gets the faster GPU engine first when this computer would get one, then downloads the model, starts it and checks
 * its speed, so the user sees what it does here without doing any of it by hand.
 */
export function LocalSetupCard({ status, disabled }: { status: LocalStatus; disabled: boolean }) {
  const t = useTranslations("localModels.setup");
  const [state, dispatch] = useReducer(transition, SETUP_IDLE);
  const [dismissed, setDismissed] = useState(readDismissed);
  const attempts = useRef(0);
  const plan = setupPlan(status, dismissed);

  const run = async (p: SetupPlan) => {
    const attempt = ++attempts.current;
    dispatch({ type: "start", attempt, plan: p });
    try {
      if (p.engine) {
        const s = await desktopCall<LocalStatus>("local-models:install-engine", { name: p.engine });
        // An engine that couldn't use the GPU is no reason to stop: the model runs on the bundled one.
        if (s.download.status === "failed") await desktopCall("local-models:dismiss");
      }
      dispatch({ type: "step", attempt, step: "download" });
      const { id } = await desktopCall<{ id: string | null }>("local-models:download", { repo: p.model.repo });
      if (!id) {
        const s = await desktopCall<LocalStatus>("local-models:status");
        return dispatch(s.download.status === "failed" ? { type: "failed", attempt, error: s.download.error } : { type: "cancelled", attempt });
      }
      dispatch({ type: "step", attempt, step: "start" });
      await startLocalModel(id);
      dispatch({ type: "step", attempt, step: "speed" });
      const s = await desktopCall<LocalStatus>("local-models:speed", { id });
      const speed = s.models.find((m) => m.id === id)?.speed;
      dispatch({ type: "done", attempt, speed: speed ? { read: speed.read, write: speed.write } : null });
    } catch (e) {
      dispatch({ type: "failed", attempt, error: message(e) });
    }
  };

  const notNow = (repo: string) => {
    const next = [...dismissed, repo].slice(-50);
    setDismissed(next);
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
    } catch {
      // Storage off: it is offered again next time.
    }
  };

  if (state.status === "done")
    return (
      <div role="status" className="flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-500/40 px-4 py-3">
        <CheckIcon size={16} className="text-emerald-600" />
        <p className="min-w-0 flex-1 text-sm leading-5">
          {state.speed ? t("done", { name: state.model.name, read: state.speed.read, write: state.speed.write }) : t("doneNoSpeed", { name: state.model.name })}
        </p>
        <button type="button" onClick={() => dispatch({ type: "dismiss" })} className={quietBtn}>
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
              <button type="button" onClick={() => notNow(plan.model.repo)} className={quietBtn}>
                {t("notNow")}
              </button>
            )}
            <button type="button" disabled={disabled} onClick={() => void run(plan)} className={getBtn}>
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
