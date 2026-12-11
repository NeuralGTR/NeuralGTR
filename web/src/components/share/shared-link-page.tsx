"use client";

import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { Markdown } from "@/components/chat/markdown";
import { DownloadIcon, FlagIcon, LogoLockup } from "@/components/ui/icons";
import { downloadFile, fileSlug } from "@/lib/chat/chat-export";
import { linkCitations } from "@/lib/search/citations";
import type { LinkView, SharedLinkView } from "@/lib/sharing/types";

import { ReportDialog } from "./report-dialog";
import { SharedSessionView } from "./shared-session-view";

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ok"; view: LinkView };

/** A shared chat as Markdown, names included. */
export function linkViewToMarkdown(chat: SharedLinkView): string {
  const parts = [`# ${chat.title}`, ""];
  for (const m of chat.messages) {
    if (m.codeRun) continue;
    parts.push(`## ${m.role === "user" ? m.author : "Assistant"}`, "");
    if (m.attachments?.length) parts.push(...m.attachments.map((a) => `- Attachment: ${a.name}`), "");
    parts.push(m.content, "");
  }
  return parts.join("\n").trimEnd() + "\n";
}

/** /share/[token]: anyone with the link reads the chat or Code session; no account, no writing. */
export function SharedLinkPage() {
  const t = useTranslations("share.sharedLinkPage");
  const format = useFormatter();
  const { token } = useParams<{ token: string }>();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [report, setReport] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    fetch(`/api/share/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!alive) return;
        if (r.ok) setState({ kind: "ok", view: data as LinkView });
        else setState({ kind: "error", message: r.status === 404 || r.status === 410 ? t("linkGone") : data.error || t("loadFailed") });
      })
      .catch(() => alive && setState({ kind: "error", message: t("unreachable") }));
    return () => {
      alive = false;
    };
  }, [token, t]);

  const view = state.kind === "ok" ? state.view : null;
  const chat = view?.kind === "chat" ? view : null;
  const code = view?.kind === "code" ? view.session : null;
  const title = chat?.title ?? code?.title ?? "";
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="mx-auto flex h-16 max-w-3xl items-center justify-between gap-3 px-4 sm:px-6">
        <Link href="/" aria-label={t("neuralgtr")}>
          <LogoLockup />
        </Link>
        {view && (
          <div className="flex items-center gap-1">
            {chat && (
              <button
                type="button"
                onClick={() => downloadFile(`${fileSlug(chat.title)}.md`, linkViewToMarkdown(chat), "text/markdown")}
                className="flex h-9 items-center gap-1.5 rounded-full px-3 text-sm text-muted hover:bg-hover hover:text-foreground"
              >
                <DownloadIcon size={15} /> <span className="hidden sm:inline">{t("markdown")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => downloadFile(`${fileSlug(title) || "session"}.json`, JSON.stringify(chat ?? code, null, 2), "application/json")}
              className="flex h-9 items-center gap-1.5 rounded-full px-3 text-sm text-muted hover:bg-hover hover:text-foreground"
            >
              <DownloadIcon size={15} /> <span className="hidden sm:inline">{t("json")}</span>
            </button>
            <button
              type="button"
              onClick={() => setReport(null)}
              className="flex h-9 items-center gap-1.5 rounded-full px-3 text-sm text-muted hover:bg-hover hover:text-foreground"
            >
              <FlagIcon size={15} /> <span className="hidden sm:inline">{t("report")}</span>
            </button>
          </div>
        )}
      </header>
      <main className="mx-auto max-w-3xl px-4 pb-16 sm:px-6">
        {state.kind === "loading" && <p className="py-10 text-sm text-muted">{t("loading")}</p>}
        {state.kind === "error" && (
          <div className="py-10">
            <p className="text-sm">{state.message}</p>
            <Link href="/app" className="mt-4 inline-block rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground">
              {t("startAChat")}
            </Link>
          </div>
        )}
        {code && (
          <>
            <SharedSessionView session={code} />
            <p className="mt-12 border-t border-border pt-6 text-center text-sm text-muted">
              {t.rich("aiCanMakeMistakes", { link: (chunks) => <Link href="/app" className="underline underline-offset-4">{chunks}</Link> })}
            </p>
          </>
        )}
        {chat && (
          <>
            <h1 className="mt-4 mb-1 text-2xl font-semibold tracking-tight">{chat.title}</h1>
            <p className="mb-8 text-sm text-muted">{t("aSharedChatRead", { value: format.dateTime(new Date(chat.updatedAt), "full") })}</p>
            <div className="flex flex-col gap-7">
              {chat.messages
                .filter((m) => !m.codeRun)
                .map((m) =>
                  m.role === "user" ? (
                    <div key={m.id} className="group flex flex-col items-end gap-1">
                      <span className="label px-1 text-xs text-muted">{m.author}</span>
                      {m.content && (
                        <div className="max-w-[85%] rounded-3xl bg-accent-soft px-5 py-2.5 text-[16px] leading-7 break-words whitespace-pre-wrap">
                          {m.content}
                        </div>
                      )}
                      {!!m.attachments?.length && <span className="text-xs text-muted">{format.list(m.attachments.map((a) => a.name), "unit")}</span>}
                    </div>
                  ) : (
                    <div key={m.id} className="group flex flex-col gap-1">
                      <span className="label text-xs text-muted">{t("assistant")}</span>
                      <Markdown text={linkCitations(m.content, m.search?.sources ?? [])} />
                      <button
                        type="button"
                        onClick={() => setReport(m.id)}
                        className="self-start rounded-full px-2 py-1 text-xs text-muted opacity-0 group-hover:opacity-100 hover:bg-hover max-md:opacity-100"
                      >
                        {t("report")}
                      </button>
                    </div>
                  ),
                )}
            </div>
            <p className="mt-12 border-t border-border pt-6 text-center text-sm text-muted">
              {t.rich("aiCanMakeMistakes", { link: (chunks) => <Link href="/app" className="underline underline-offset-4">{chunks}</Link> })}
            </p>
          </>
        )}
      </main>
      <ReportDialog open={report !== undefined} onClose={() => setReport(undefined)} target={{ token, messageId: report ?? undefined }} />
    </div>
  );
}
