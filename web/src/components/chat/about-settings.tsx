"use client";

import { useFormatter, useTranslations } from "next-intl";

import { useDesktopUpdates } from "@/hooks/use-desktop-updates";
import { BUILD_ID } from "@/lib/app-version";
import { aboutUpdate, type UpdateView } from "@/lib/desktop/update-status";
import { SOURCE_URL } from "@/lib/site";
import { absoluteUrl } from "@/lib/site-url";

import { Group, Row, secondaryBtn } from "./settings-controls";

const linkBtn = `${secondaryBtn} inline-flex items-center justify-center`;

/**
 * Settings → About (docs/product/web.md#updates): the version, and in the desktop app its updates (status, Check now,
 * Restart to update; docs/product/desktop.md#updates). In a browser the page is always the newest build.
 */
export function AboutSettings({ desktop }: { desktop: boolean }) {
  const t = useTranslations("settings.about");
  const updates = useDesktopUpdates();
  const v = desktop ? updates.view : null;

  return (
    <>
      <Group>
        {v ? (
          <DesktopVersion view={v} refused={updates.refused} onCheck={updates.check} onRestart={updates.restart} />
        ) : desktop ? (
          // An app too old to answer: the menu's Check for Updates… still works.
          <Row title={t("desktopTitle")} hint={t("olderApp")}>
            {null}
          </Row>
        ) : (
          <Row title={t("webTitle")} hint={BUILD_ID ? t("webHintBuild", { build: BUILD_ID.slice(0, 12) }) : t("webHint")}>
            <a href={absoluteUrl("/changelog")} target="_blank" rel="noreferrer" className={linkBtn}>
              {t("whatsNew")}
            </a>
          </Row>
        )}
        {v && (
          <Row title={t("releaseNotes")} hint={t("releaseNotesHint")}>
            <a href={absoluteUrl("/changelog")} target="_blank" rel="noreferrer" className={linkBtn}>
              {t("changelog")}
            </a>
          </Row>
        )}
      </Group>
      <Group>
        {SOURCE_URL && (
          <Row title={t("openSource")} hint={t("openSourceHint")}>
            <a href={SOURCE_URL} target="_blank" rel="noreferrer" className={linkBtn}>
              {t("sourceCode")}
            </a>
          </Row>
        )}
        <Row title={t("legal")} hint={t("legalHint")}>
          <div className="flex flex-wrap gap-2 sm:justify-end">
            <a href={absoluteUrl("/privacy-policy")} target="_blank" rel="noreferrer" className={linkBtn}>
              {t("privacyPolicy")}
            </a>
            <a href={absoluteUrl("/terms")} target="_blank" rel="noreferrer" className={linkBtn}>
              {t("terms")}
            </a>
          </div>
        </Row>
      </Group>
    </>
  );
}

function DesktopVersion({ view, refused, onCheck, onRestart }: { view: UpdateView; refused: string | null; onCheck: () => void; onRestart: () => void }) {
  const t = useTranslations("settings.about");
  const format = useFormatter();
  const { line, action, busy } = aboutUpdate(view);
  const next = view.newer?.version ?? "";
  const checked = view.checkedAt === null ? "" : format.dateTime(new Date(view.checkedAt), { dateStyle: "medium", timeStyle: "short" });
  const lines: Record<typeof line, string> = {
    off: t("lines.off"),
    notChecked: t("lines.notChecked"),
    upToDate: t("lines.upToDate", { when: checked }),
    checking: t("lines.checking"),
    downloading: t("lines.downloading"),
    ready: next ? t("lines.readyVersion", { version: next }) : t("lines.ready"),
    failed: t("lines.failed", { error: view.error ?? "" }),
    rollingOut: t("lines.rollingOut", { version: next }),
    systemUpdates: t("lines.systemUpdates", { version: next }),
    store: t("lines.store", { version: next }),
    download: t("lines.download", { version: next }),
  };
  return (
    <Row
      title={t("version", { version: view.version })}
      hint={
        <>
          <span role="status" aria-live="polite" className={line === "failed" ? "text-danger" : undefined}>
            {lines[line]}
          </span>
          {refused && <span className="mt-1 block text-danger">{refused}</span>}
        </>
      }
    >
      {action === "check" && (
        <button type="button" onClick={onCheck} className={secondaryBtn}>
          {line === "rollingOut" ? t("getItNow") : t("checkNow")}
        </button>
      )}
      {action === "restart" && (
        <button type="button" onClick={onRestart} className="rounded-full bg-foreground px-4 py-2 text-sm font-medium whitespace-nowrap text-background transition-opacity hover:opacity-85">
          {t("restart")}
        </button>
      )}
      {action === "download" && view.newer && (
        <a href={view.newer.url} target="_blank" rel="noreferrer" className={linkBtn}>
          {t("download")}
        </a>
      )}
      {busy && (
        <button type="button" disabled className={`${secondaryBtn} opacity-40`}>
          {line === "checking" ? t("checking") : t("downloading")}
        </button>
      )}
    </Row>
  );
}
