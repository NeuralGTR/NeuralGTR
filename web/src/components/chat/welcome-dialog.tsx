"use client";

import { useTranslations } from "next-intl";
import { useReducer, useRef, type ComponentType } from "react";

import { BoltIcon, GlobeIcon, HeartIcon, LinkIcon, LogoMark, MonitorIcon, ShieldIcon, type IconProps } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { useLocalStatus } from "@/hooks/use-local-models";
import { FIRST_RUN_IDLE, firstRunBusy, firstRunError, firstRunTransition } from "@/lib/models/first-run-machine";
import { downloadBusy, downloadShare, firstRunPick, runFirstRun } from "@/lib/models/local-models";

import { gbOf } from "./local-models-settings";

/** Set once the welcome has been closed on this device. */
export const WELCOME_KEY = "neuralgtr.welcome";
/** Set once the desktop app's "where should your chats run?" has been answered (its own key, so earlier installs see it once too). */
export const SETUP_KEY = "neuralgtr.setup";

/** Where the desktop app's first chats run: a model on this computer, the user's own key, or our hosted models. */
export type Route = "local" | "key" | "hosted";

interface Point {
  title: string;
  text: string;
  icon: ComponentType<IconProps>;
}


interface WelcomeDialogProps {
  open: boolean;
  onClose: () => void;
  /**
   * In the desktop app: ask where chats should run instead of the browser welcome. `ready`: a local model was set up
   * in the dialog itself (docs/product/desktop.md#first-run), so nothing more needs opening.
   */
  onChoose?: (route: Route, ready?: boolean) => void;
}

/** The first-run welcome (docs/product/web.md#welcome): what NeuralGTR stands for, shown once per device. */
export function WelcomeDialog({ open, onClose, onChoose }: WelcomeDialogProps) {
  const t = useTranslations("chat.welcomeDialog");
  // On this computer in one click: the best model for it, downloaded and started while the dialog shows how far it is.
  const status = useLocalStatus();
  const [run, dispatch] = useReducer(firstRunTransition, FIRST_RUN_IDLE);
  const attempt = useRef(0);
  const pick = run.status === "working" ? run.pick : firstRunPick(status);
  const device = status?.hardware.platform === "darwin" ? "mac" : "other";
  const setUpHere = () => {
    if (!pick || firstRunBusy(run)) return;
    const id = ++attempt.current;
    dispatch({ type: "start", attempt: id, pick });
    void runFirstRun(pick).then((r) => {
      if (typeof r === "object") return dispatch({ type: "failed", attempt: id, error: r.error });
      dispatch({ type: "done", attempt: id });
      if (r === "started") onChoose?.("local", true);
    });
  };
  const d = status?.download;
  const share = d ? downloadShare(d) : null;
  const localText = !pick
    ? t("routes.localText")
    : pick.kind === "get"
      ? t("routes.localGet", { name: pick.name, size: gbOf(pick.size), device })
      : t("routes.localStart", { name: pick.name, device });
  // Only promises docs/product/direction.md marks true.
  const POINTS: Point[] = [
    { title: t("points.private"), text: t("points.privateText"), icon: ShieldIcon },
    { title: t("points.anyModel"), text: t("points.anyModelText"), icon: MonitorIcon },
    { title: t("points.realWork"), text: t("points.realWorkText"), icon: BoltIcon },
    { title: t("points.free"), text: t("points.freeText"), icon: HeartIcon },
  ];
  // The desktop app's first question (docs/product/desktop.md#first-run). Every line about where data goes is one
  // docs/product/direction.md marks true.
  const ROUTES: { route: Route; title: string; tag?: string; text: string; icon: ComponentType<IconProps> }[] = [
    { route: "local", title: t("routes.local"), tag: t("routes.recommended"), text: localText, icon: MonitorIcon },
    { route: "key", title: t("routes.key"), text: t("routes.keyText"), icon: LinkIcon },
    { route: "hosted", title: t("routes.hosted"), text: t("routes.hostedText"), icon: GlobeIcon },
  ];
  if (onChoose)
    return (
      <Modal open={open} onClose={() => onChoose("hosted")} title={t("whereShouldYourChats")} hideTitle className="w-[min(30rem,calc(100vw-2rem))]">
        <div className="overflow-y-auto px-7 pt-8 pb-7">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-foreground text-background">
            <LogoMark size={24} />
          </span>
          <h2 className="mt-5 text-[22px] leading-tight font-semibold tracking-[-0.02em]">{t("whereShouldYourChats")}</h2>
          <p className="mt-1.5 text-sm leading-6 text-muted">
            {t("neuralgtrWorksWithAny")}
          </p>
          <div className="mt-6 flex flex-col gap-2.5">
            {ROUTES.map((r, i) => (
              <button
                key={r.route}
                type="button"
                onClick={() => (r.route === "local" && pick ? setUpHere() : onChoose(r.route))}
                aria-busy={r.route === "local" && firstRunBusy(run) ? true : undefined}
                data-autofocus={i === 0 ? true : undefined}
                className={`animate-fade-up flex gap-3.5 rounded-2xl border p-4 text-left transition-colors hover:bg-hover ${
                  i === 0 ? "border-foreground/40" : "border-border"
                }`}
                style={{ animationDelay: `${80 + i * 60}ms` }}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface">
                  <r.icon size={17} />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {r.title}
                    {r.tag && <span className="rounded-full bg-foreground px-2 py-px text-[10.5px] leading-4 text-background">{r.tag}</span>}
                  </span>
                  <span className="mt-0.5 text-[13px] leading-5 text-muted">{r.text}</span>
                  {r.route === "local" && run.status === "working" && (
                    <span className="mt-2.5 flex flex-col gap-1.5" aria-live="polite">
                      <span className="text-[13px] font-medium">
                        {d && downloadBusy(d) ? t("routes.localDownloading", { name: run.pick.name }) : t("routes.localStarting", { name: run.pick.name })}
                      </span>
                      {d && downloadBusy(d) && (
                        <span className="h-1 overflow-hidden rounded-full bg-surface">
                          <span
                            className={`block h-full rounded-full bg-accent ${share === null ? "w-1/4 animate-pulse" : ""}`}
                            style={share === null ? undefined : { width: `${Math.max(2, share * 100)}%` }}
                          />
                        </span>
                      )}
                      {run.pick.kind === "get" && <span className="text-xs text-muted">{t("routes.localLater")}</span>}
                    </span>
                  )}
                  {r.route === "local" && firstRunError(run) && (
                    <span className="mt-2 text-xs text-danger" role="alert">
                      {t("routes.localFailed", { error: firstRunError(run)! })}
                    </span>
                  )}
                </span>
              </button>
            ))}
          </div>
        </div>
      </Modal>
    );
  return (
    <Modal open={open} onClose={onClose} title={t("welcomeToNeuralgtr")} hideTitle className="w-[min(27rem,calc(100vw-2rem))]">
      <div className="overflow-y-auto px-7 pt-8 pb-7">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-foreground text-background">
          <LogoMark size={24} />
        </span>
        <h2 className="mt-5 text-[22px] leading-tight font-semibold tracking-[-0.02em]">{t("welcomeToNeuralgtr")}</h2>
        <p className="mt-1.5 text-sm leading-6 text-muted">{t("yourPrivateAiWorkspace")}</p>
        <ul className="mt-6 flex flex-col gap-4">
          {POINTS.map((p, i) => (
            <li key={p.title} className="animate-fade-up flex gap-3.5" style={{ animationDelay: `${80 + i * 60}ms` }}>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface">
                <p.icon size={17} />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-sm font-medium">{p.title}</span>
                <span className="text-[13px] leading-5 text-muted">{p.text}</span>
              </span>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={onClose}
          data-autofocus
          className="mt-7 h-11 w-full rounded-full bg-accent text-sm font-medium text-accent-foreground transition-opacity hover:opacity-85"
        >
          {t("startChatting")}
        </button>
      </div>
    </Modal>
  );
}
