"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { AlertIcon, ChevronDownIcon, GlobeIcon } from "@/components/ui/icons";
import { sourcesForReply } from "@/lib/search/citations";
import { siteOf, sourceNotes, sourceSites } from "@/lib/search/source-notes";
import type { SearchInfo } from "@/types/chat";

/** Web search status line above a reply, with the sources it used. */
export function SearchSources({ search }: { search: SearchInfo }) {
  const t = useTranslations("chat.searchSources");
  const [open, setOpen] = useState(false);
  const sources = search.sources ?? [];
  const busy = search.status === "searching" || search.status === "reading";
  const research = String(!!search.research);
  const round = search.research && search.round ? search.round : 0;
  const count = sources.length;
  const error = search.error ?? t("status.unknownError");
  const label = search.links
    ? search.status === "failed"
      ? t("status.linksFailed", { error })
      : search.status === "reading"
        ? t("status.readingLinks", { count })
        : search.status === "stopped"
          ? t("status.linksStopped")
          : t("status.readLinks", { count })
    : search.status === "failed"
      ? t("status.searchFailed", { error })
      : search.status === "stopped"
        ? t("status.stopped", { research, count })
      : search.status === "searching"
        ? search.queries?.length
          ? t("status.searchingQueries", { research, round, queries: search.queries.join(" · ") })
          : t("status.searching", { research })
        : search.status === "reading"
          ? t("status.reading", { research, round, count })
          : count
            ? t("status.done", { research, queries: search.queries?.length ?? 1, count })
            : t("status.noResults");

  return (
    <div className="mb-1 text-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={!sources.length || busy}
        aria-expanded={open}
        className={`flex max-w-full items-center gap-1.5 text-muted transition-colors enabled:hover:text-foreground ${
          search.status === "failed" ? "text-danger" : ""
        }`}
      >
        <GlobeIcon size={15} className={busy ? "animate-pulse" : ""} />
        <span className="truncate">{label}</span>
        {!!sources.length && !busy && <ChevronDownIcon size={14} className={open ? "rotate-180" : ""} />}
      </button>
      {open && (
        <ol className="mt-2 flex flex-col gap-1.5 border-l border-border pl-3">
          {search.queries && search.queries.length > 0 && (
            <li className="text-xs text-muted">{t("queries", { join: search.queries.join(" · ") })}</li>
          )}
          {search.service && <li className="text-xs text-muted">{t("service")}</li>}
          {sources.map((s) => (
            <li key={s.n} className="min-w-0">
              <a href={s.url} target="_blank" rel="noreferrer noopener" className="group flex min-w-0 items-baseline gap-2">
                <span className="text-xs text-muted tabular-nums">[{s.n}]</span>
                <span className="min-w-0">
                  <span className="block truncate group-hover:underline">{s.title}</span>
                  <span className="block truncate text-xs text-muted">{siteOf(s.url)}{s.published ? ` · ${s.published}` : ""}</span>
                </span>
              </a>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * A small "Sources" button under a finished search reply. It stays closed so the reply stays
 * short; one click lists every numbered source with its link, so each claim can be checked.
 * Cited sources come first; the rest follow, dimmed.
 */
/** `checks`: the warnings about figures not found in the cited sources and repeated items (Settings → Tools → Citation numbers). */
export function SourceList({ content, search, checks = false }: { content: string; search: SearchInfo; checks?: boolean }) {
  const t = useTranslations("chat.searchSources");
  const [open, setOpen] = useState(false);
  const list = sourcesForReply(content, search.sources ?? []);
  if (!list.length) return null;
  const { unverified, repeated } = checks ? sourceNotes(content, search.sources ?? []) : {};
  return (
    <div className="mt-1 text-sm">
      {unverified && <Note className="text-danger">{unverified}</Note>}
      {repeated && <Note className="text-muted">{repeated}</Note>}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title={t("showThePagesThis")}
        className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs text-muted transition-colors hover:bg-hover hover:text-foreground"
      >
        <GlobeIcon size={13} />
        <span>{t("sources")}</span>
        <span className="truncate @max-md:hidden">· {sourceSites(list)}</span>
        <ChevronDownIcon size={12} className={open ? "rotate-180" : ""} />
      </button>
      {open && (
        <ol aria-label={t("sources")} className="mt-2 flex flex-col gap-1 border-l border-border pl-3">
          {list.map((s) => (
            <li key={s.n} className={`min-w-0 ${s.cited ? "" : "opacity-70"}`}>
              <a href={s.url} target="_blank" rel="noreferrer noopener" className="group flex min-w-0 items-baseline gap-2">
                <span className="text-xs text-muted tabular-nums">[{s.n}]</span>
                <span className="min-w-0 truncate">
                  <span className="group-hover:underline">{s.title}</span>
                  <span className="text-xs text-muted">
                    {" "}
                    · {siteOf(s.url)}
                    {s.published ? ` · ${s.published}` : ""}
                  </span>
                </span>
              </a>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Something to check in a search reply (lib/search/source-notes.ts). */
function Note({ className, children }: { className: string; children: string }) {
  return (
    <p role="note" className={`mb-1.5 flex items-start gap-1.5 text-xs ${className}`}>
      <AlertIcon size={13} className="mt-px shrink-0" />
      <span>{children}</span>
    </p>
  );
}
