import { useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";

import {
  ArrowLeftIcon,
  BranchIcon,
  CodeIcon,
  FolderIcon,
  MonitorIcon,
  ShieldIcon,
  SparkleIcon,
  TerminalIcon,
  UndoIcon,
} from "@/components/ui/icons";
import { DOWNLOAD_URL } from "@/lib/site";

/**
 * The web app's Code page (sidebar -> Code). The coding agent runs in NeuralGTR Desktop, on the user's own
 * computer (docs/product/desktop.md); until the app is released this page explains it. Only claims that are true
 * today or clearly marked as coming (docs/product/direction.md). The screenshot is a real session, in the theme
 * the page is shown in (`brand-light` / `brand-dark`, globals.css; captured as docs/product/web.md#code-page says).
 */

const FEATURES = [
  { id: "project", icon: FolderIcon },
  { id: "private", icon: ShieldIcon },
  { id: "anyModel", icon: SparkleIcon },
  { id: "reviewable", icon: UndoIcon },
  { id: "parallel", icon: BranchIcon },
  { id: "terminal", icon: TerminalIcon },
] as const;

/**
 * `embedded`: inside the app's shell (the sidebar is there), so no page frame or back link. `action`: a second
 * button beside the download one (Code Remotely, components/code/remote-code.tsx).
 */
export function CodePage({
  embedded = false,
  action,
}: {
  embedded?: boolean;
  action?: ReactNode;
}) {
  const t = useTranslations("code.codePage");
  const featureText: Record<(typeof FEATURES)[number]["id"], { title: string; body: string }> = {
    project: { title: t("features.project"), body: t("features.projectBody") },
    private: { title: t("features.private"), body: t("features.privateBody") },
    anyModel: { title: t("features.anyModel"), body: t("features.anyModelBody") },
    reviewable: { title: t("features.reviewable"), body: t("features.reviewableBody") },
    parallel: { title: t("features.parallel"), body: t("features.parallelBody") },
    terminal: { title: t("features.terminal"), body: t("features.terminalBody") },
  };
  const Root = embedded ? "div" : "main";
  return (
    <Root
      className={
        embedded ? "text-foreground" : "min-h-dvh bg-background text-foreground"
      }
    >
      <div
        className={`mx-auto w-full max-w-5xl px-4 pb-16 sm:px-6 ${embedded ? "" : "pt-6"}`}
      >
        {!embedded && (
          <Link
            href="/app"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-muted transition-colors hover:bg-hover hover:text-foreground"
          >
            <ArrowLeftIcon size={16} />
            {t("backToChats")}
          </Link>
        )}

        <header
          className={`${embedded ? "mt-6" : "mt-10"} mx-auto flex max-w-2xl flex-col items-center gap-4 text-center`}
        >
          <span className="flex size-12 items-center justify-center rounded-xl border border-border bg-surface">
            <CodeIcon size={24} />
          </span>
          <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
            {t("aCodingAgentOn")}
          </h1>
          <p className="text-base text-muted text-pretty">
            {t("neuralgtrCodeReadsYour")}
          </p>
          <div className="mt-2 flex w-full flex-col items-center gap-2 sm:w-auto">
            <div className="flex w-full flex-col items-center gap-2 sm:w-auto sm:flex-row">
              {DOWNLOAD_URL ? (
                <Link
                  href="/download"
                  className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-accent px-6 text-sm font-medium text-accent-foreground hover:opacity-90 sm:w-auto"
                >
                  <MonitorIcon size={16} />
                  {t("downloadNeuralgtrDesktop")}
                </Link>
              ) : (
                <button
                  type="button"
                  disabled
                  className="inline-flex min-h-11 w-full cursor-not-allowed items-center justify-center gap-2 rounded-full bg-accent px-6 text-sm font-medium text-accent-foreground opacity-60 sm:w-auto"
                >
                  <MonitorIcon size={16} />
                  {t("neuralgtrDesktopComingSoon")}
                </button>
              )}
              {action}
            </div>
            <p className="text-xs text-muted">
              {t("freeForMacosWindows")}
            </p>
          </div>
        </header>

        <figure className="mt-10 overflow-hidden rounded-2xl border border-border bg-surface shadow-pop">
          {/* eslint-disable-next-line @next/next/no-img-element -- a fixed screenshot; both themes ship, only one shows */}
          <img
            src="/site/changes-light.png"
            alt={t("neuralgtrCodeAfterFixing")}
            width={1600}
            height={925}
            className="brand-light h-auto w-full"
          />
          {/* eslint-disable-next-line @next/next/no-img-element -- see above */}
          <img
            src="/site/changes-dark.png"
            alt=""
            aria-hidden
            width={1600}
            height={925}
            className="brand-dark h-auto w-full"
          />
        </figure>

        <section className="mt-14">
          <h2 className="sr-only">{t("whatItDoes")}</h2>
          <ul className="grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(({ id, icon: Icon }) => (
              <li key={id} className="flex gap-3">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface text-muted">
                  <Icon size={16} />
                </span>
                <div>
                  <h3 className="font-medium">{featureText[id].title}</h3>
                  <p className="mt-1 text-sm text-muted">{featureText[id].body}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Root>
  );
}
