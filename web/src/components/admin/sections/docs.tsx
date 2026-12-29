"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Badge, Button, Field, Notice } from "@/components/account/ui";
import { DocMarkdown } from "@/components/docs/doc-markdown";
import "@/components/docs/docs.css";
import { useAdminAction, useAdminData } from "@/hooks/use-admin-data";
import { api } from "@/lib/accounts/client";
import { newDocTemplate, parseDoc, type StaleReason } from "@/lib/docs/pages";
import type { AdminDoc, AdminDocItem } from "@/lib/server/docs/store";

import { ConsoleLink, useConsole } from "../console-context";
import { Loading } from "../shared";

type DocsList = { items: AdminDocItem[]; site: string | null };

/** Where a page is on the docs site: its own host, or /docs on this one. */
function useSiteLink(site: string | null | undefined) {
  const { productUrl } = useConsole();
  return (slug: string) => (site ? `${site}/${slug}` : productUrl(`/docs/${slug}`));
}

function StatusBadges({ d }: { d: AdminDocItem }) {
  const t = useTranslations("admin.docs");
  const stale: Record<StaleReason, string> = {
    "review-old": t("stale.reviewOld"),
    "never-reviewed": t("stale.neverReviewed"),
    "source-changed": t("stale.sourceChanged"),
    "repo-changed": t("stale.repoChanged"),
  };
  return (
    <>
      {d.status === "live" ? <Badge tone="strong">{t("status.live")}</Badge> : d.status === "hidden" ? <Badge>{t("status.hidden")}</Badge> : <Badge>{t("status.draft")}</Badge>}
      {d.origin === "new" ? <Badge>{t("origin.new")}</Badge> : d.origin === "edited" ? <Badge>{t("origin.edited")}</Badge> : null}
      {d.unpublishedChanges && <Badge>{t("unpublishedChanges")}</Badge>}
      {d.stale.map((r) => (
        <Badge key={r} tone="danger">
          {stale[r]}
        </Badge>
      ))}
    </>
  );
}

/** The docs site's pages (docs/product/docs-site.md#the-admin-console): a list, or one page's editor. */
export function DocsSection({ slug }: { slug: string | null }) {
  return slug ? <DocEditor key={slug} slug={slug} /> : <DocsList />;
}

function DocsList() {
  const t = useTranslations("admin.docs");
  const { can, go } = useConsole();
  const manage = can("docs.manage");
  const { data, error } = useAdminData<DocsList>("/api/admin/docs");
  const a = useAdminAction();
  const [staleOnly, setStaleOnly] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newSlug, setNewSlug] = useState("");
  const siteLink = useSiteLink(data?.site);
  const items = data?.items.filter((d) => !staleOnly || d.stale.length) ?? [];
  const staleCount = data?.items.filter((d) => d.stale.length).length ?? 0;
  return (
    <>
      <p className="mb-4 text-sm leading-5 text-muted">{t("intro")}</p>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant={staleOnly ? "secondary" : "ghost"} onClick={() => setStaleOnly(false)}>
          {t("filterAll", { count: data?.items.length ?? 0 })}
        </Button>
        <Button variant={staleOnly ? "ghost" : "secondary"} onClick={() => setStaleOnly(true)}>
          {t("filterStale", { count: staleCount })}
        </Button>
        {manage && !creating && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            {t("newPage")}
          </Button>
        )}
      </div>
      {creating && (
        <form
          className="mb-6 grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            const s = newSlug.trim();
            void a.run(async () => {
              await api("/api/admin/docs", { body: { slug: s, text: newDocTemplate(new Date().toISOString().slice(0, 10)) } });
              go({ section: "docs", docSlug: s });
            });
          }}
        >
          <Field label={t("address")} value={newSlug} onChange={(e) => setNewSlug(e.target.value.toLowerCase())} placeholder={t("addressPlaceholder")} />
          <Button type="submit" variant="primary" busy={a.busy}>
            {t("create")}
          </Button>
          <Button variant="ghost" onClick={() => setCreating(false)}>
            {t("cancel")}
          </Button>
        </form>
      )}
      {a.notice}
      {error && <Notice>{error}</Notice>}
      {!data && !error && <Loading />}
      {data && items.length === 0 && <p className="text-sm text-muted">{staleOnly ? t("noStalePages") : t("noPages")}</p>}
      <ul className="divide-y divide-border">
        {items.map((d) => (
          <li key={d.slug} className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <ConsoleLink to={{ section: "docs", docSlug: d.slug }} className="font-medium hover:underline">
                {d.title}
              </ConsoleLink>
              <p className="mt-0.5 truncate font-mono text-xs text-muted">/{d.slug}</p>
              <p className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <StatusBadges d={d} />
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-3 text-sm text-muted">
              {d.reviewed && <span>{t("reviewedOn", { date: new Date(`${d.reviewed}T12:00:00Z`) })}</span>}
              {d.status === "live" && (
                <a href={siteLink(d.slug)} target="_blank" rel="noreferrer" className="hover:underline">
                  {t("view")}
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function DocEditor({ slug }: { slug: string }) {
  const t = useTranslations("admin.docs");
  const { can, go } = useConsole();
  const manage = can("docs.manage");
  const { data, error, reload } = useAdminData<{ doc: AdminDoc }>(`/api/admin/docs/${encodeURIComponent(slug)}`);
  const list = useAdminData<DocsList>("/api/admin/docs");
  const siteLink = useSiteLink(list.data?.site);
  const a = useAdminAction();
  // The text being edited; null until it differs from the saved draft.
  const [text, setText] = useState<string | null>(null);
  const [tab, setTab] = useState<"edit" | "preview">("edit");
  const doc = data?.doc;
  const current = text ?? doc?.draft ?? "";
  const parsed = parseDoc(current);
  const dirty = !!doc && text !== null && text !== doc.draft;

  const act = (action: "publish" | "unpublish" | "discard" | "rebase", done: string) =>
    a.run(async () => {
      if (dirty) await api(`/api/admin/docs/${encodeURIComponent(slug)}`, { method: "PUT", body: { text: current } });
      const res = await api<{ doc: AdminDoc | null }>(`/api/admin/docs/${encodeURIComponent(slug)}`, { body: { action } });
      setText(null);
      if (!res.doc) go({ section: "docs" });
      else await reload();
      return done;
    });

  if (error) return <Notice>{error}</Notice>;
  if (!doc) return <Loading />;
  return (
    <>
      <p className="mb-3 text-sm">
        <ConsoleLink to={{ section: "docs" }} className="text-muted hover:underline">
          {t("backToPages")}
        </ConsoleLink>
      </p>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{doc.title}</h2>
          <p className="mt-0.5 font-mono text-xs text-muted">/{doc.slug}</p>
          <p className="mt-2 flex flex-wrap items-center gap-1.5">
            <StatusBadges d={doc} />
          </p>
          {doc.updatedAt && (
            <p className="mt-2 text-xs text-muted">
              {t("lastChange", { date: new Date(doc.updatedAt), by: doc.updatedBy ?? "none" })}
            </p>
          )}
        </div>
        {doc.status === "live" && (
          <a href={siteLink(doc.slug)} target="_blank" rel="noreferrer" className="shrink-0 text-sm text-muted hover:underline">
            {t("openOnSite")}
          </a>
        )}
      </div>
      {doc.stale.includes("repo-changed") && (
        <div className="mb-4">
          <Notice kind="info">{t("repoChangedHelp")}</Notice>
        </div>
      )}
      {a.notice}
      <div className="mb-3 flex gap-1 lg:hidden" role="tablist">
        <Button variant={tab === "edit" ? "secondary" : "ghost"} onClick={() => setTab("edit")}>
          {t("edit")}
        </Button>
        <Button variant={tab === "preview" ? "secondary" : "ghost"} onClick={() => setTab("preview")}>
          {t("preview")}
        </Button>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <label className={`${tab === "edit" ? "block" : "hidden"} lg:block`}>
          <span className="sr-only">{t("pageText")}</span>
          <textarea
            value={current}
            readOnly={!manage}
            onChange={(e) => setText(e.target.value)}
            spellCheck
            className="h-[60dvh] w-full resize-y rounded-lg border border-border bg-background p-3 font-mono text-[13px] leading-5 outline-none focus:border-muted"
          />
        </label>
        <div className={`${tab === "preview" ? "block" : "hidden"} h-[60dvh] overflow-y-auto rounded-lg border border-border p-4 lg:block`}>
          {parsed.ok ? (
            <div className="docs docs-prose bg-transparent!">
              <h1 className="text-2xl font-semibold">{parsed.meta.title}</h1>
              <p className="mt-2 text-muted">{parsed.meta.description}</p>
              <DocMarkdown body={parsed.body} base="" anchorLabel={t("linkToSection")} />
            </div>
          ) : (
            <Notice>{parsed.error}</Notice>
          )}
        </div>
      </div>
      {manage && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            variant="secondary"
            busy={a.busy}
            disabled={!dirty || !parsed.ok}
            onClick={() =>
              void a.run(async () => {
                await api(`/api/admin/docs/${encodeURIComponent(slug)}`, { method: "PUT", body: { text: current } });
                setText(null);
                await reload();
                return t("draftSaved");
              })
            }
          >
            {t("saveDraft")}
          </Button>
          <Button variant="primary" busy={a.busy} disabled={!parsed.ok || (!dirty && !doc.unpublishedChanges && doc.status === "live")} onClick={() => void act("publish", t("published"))}>
            {t("publish")}
          </Button>
          {doc.status === "live" && (
            <Button
              variant="ghost"
              busy={a.busy}
              onClick={() => {
                if (window.confirm(t("confirmUnpublish", { title: doc.title }))) void act("unpublish", t("unpublished"));
              }}
            >
              {t("unpublish")}
            </Button>
          )}
          {doc.stale.includes("repo-changed") && (
            <Button variant="ghost" busy={a.busy} onClick={() => void act("rebase", t("rebased"))}>
              {t("rebase")}
            </Button>
          )}
          {doc.origin !== "repo" || doc.status !== "live" || doc.unpublishedChanges ? (
            <Button
              variant="danger"
              busy={a.busy}
              onClick={() => {
                const ask = doc.origin === "new" ? t("confirmDelete", { title: doc.title }) : t("confirmDiscard", { title: doc.title });
                if (window.confirm(ask)) void act("discard", doc.origin === "new" ? t("deleted") : t("discarded"));
              }}
            >
              {doc.origin === "new" ? t("delete") : t("discard")}
            </Button>
          ) : null}
        </div>
      )}
    </>
  );
}
