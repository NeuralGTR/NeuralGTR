"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import { Modal } from "@/components/ui/modal";
import { desktopBridge, desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";

/** What the desktop app says about the ChatGPT plan sign-in (desktop/src/chatgpt-plan-rules.ts `PlanView`); no token. */
interface PlanView {
  available: boolean;
  status: "signed-out" | "waiting" | "signed-in";
  email: string;
  planUsage: boolean;
  welcomed: boolean;
  error: string | null;
  usageUrl: string;
  keychain?: boolean;
}


const button = "rounded-full border border-border px-3.5 py-1.5 text-sm font-medium hover:bg-surface";

/**
 * Settings → Models → Providers in the desktop app: signing in with a ChatGPT plan instead of an API key
 * (docs/product/providers.md#chatgpt-plan). Shown only while the app has it on (`NEURALGTR_PLAN_SIGNIN`). The words
 * OpenAI asks apps to use ("Continue with ChatGPT", "Using ChatGPT plan", Manage usage, the one-time notice) are here.
 */
export function ChatGptPlanSettings({ onModelsChanged }: { onModelsChanged?: () => void }) {
  const t = useTranslations("settings.models.chatgptPlan");
  const [plan, setPlan] = useState<PlanView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const usable = useRef<boolean | null>(null);

  const show = useCallback(
    (p: PlanView) => {
      setPlan(p);
      // The plan's models come and go with the sign-in: the picker asks again.
      const now = p.status === "signed-in" && p.planUsage;
      if (usable.current !== null && usable.current !== now) onModelsChanged?.();
      usable.current = now;
    },
    [onModelsChanged],
  );

  useEffect(() => {
    if (!desktopBridge()) return;
    let live = true;
    desktopCall<PlanView>("plan:status")
      .then((p) => live && show(p))
      .catch(() => undefined);
    const off = onDesktopEvent("plan:changed", (p) => show(p as PlanView));
    return () => {
      live = false;
      off();
    };
  }, [show]);

  const call = async (channel: string) => {
    setError(null);
    try {
      show(await desktopCall<PlanView>(channel));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (!plan?.available) return null;
  const errors: Record<string, () => string> = {
    planDeclined: () => t("errors.planDeclined"),
    planStateMismatch: () => t("errors.planStateMismatch"),
    planTimedOut: () => t("errors.planTimedOut"),
    planUnreachable: () => t("errors.planUnreachable"),
    planExpired: () => t("errors.planExpired"),
    planFailed: () => t("errors.planFailed"),
  };
  const failed = plan.error ? (errors[plan.error] ?? errors.planFailed)() : null;

  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-border p-4">
      <h3 className="text-sm font-semibold">{t("title")}</h3>
      {plan.status === "signed-in" ? (
        <>
          <p className="text-sm">
            <span className="font-medium">{plan.planUsage ? t("using") : t("noPlanUsage")}</span>
            {plan.email && <span className="text-muted"> · {t("signedInAs", { email: plan.email })}</span>}
          </p>
          <div className="flex flex-wrap gap-2">
            <a className={button} href={plan.usageUrl} target="_blank" rel="noreferrer">
              {t("manageUsage")}
            </a>
            {!plan.planUsage && (
              <button type="button" className={button} onClick={() => void call("plan:sign-in")}>
                {t("continue")}
              </button>
            )}
            <button type="button" className={button} onClick={() => void call("plan:sign-out")}>
              {t("signOut")}
            </button>
          </div>
          {plan.keychain === false && <p className="text-xs text-muted">{t("noKeychain")}</p>}
        </>
      ) : plan.status === "waiting" ? (
        <>
          <p className="text-sm text-muted">{t("waiting")}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} onClick={() => void call("plan:reopen")}>
              {t("openAgain")}
            </button>
            <button type="button" className={button} onClick={() => void call("plan:cancel")}>
              {t("cancel")}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm leading-5 text-muted">{t("intro")}</p>
          <div>
            <button type="button" className={`${button} bg-foreground text-background hover:bg-foreground/90`} onClick={() => void call("plan:sign-in")}>
              {t("continue")}
            </button>
          </div>
        </>
      )}
      {(failed || error) && <p className="text-sm text-danger">{failed ?? error}</p>}
      <Modal open={plan.status === "signed-in" && plan.planUsage && !plan.welcomed} onClose={() => void call("plan:welcomed")} title={t("welcomeTitle")}>
        <div className="flex flex-col gap-4 px-6 pt-2 pb-6">
          <p className="text-sm leading-5 text-muted">{t("welcomeText")}</p>
          <div className="flex justify-end">
            <button type="button" className={button} onClick={() => void call("plan:welcomed")}>
              {t("gotIt")}
            </button>
          </div>
        </div>
      </Modal>
    </section>
  );
}
