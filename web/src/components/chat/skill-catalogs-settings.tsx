"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";

import { TrashIcon } from "@/components/ui/icons";
import { desktopCall } from "@/lib/desktop/desktop-bridge";

import { Row, input, secondaryBtn } from "./settings-controls";

/** A catalog as the desktop main process keeps it (desktop/src/code/skill-catalogs.ts). */
interface Catalog {
  url: string;
  name: string;
  version: string;
  skills: string[];
  checked?: string;
  pending?: string;
  error?: string;
}

type Status = { status: "idle" } | { status: "working"; url: string } | { status: "note"; text: string } | { status: "error"; text: string };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Tool)?Error: /, "");

/**
 * Settings → Skills → **Skill catalogs** in NeuralGTR Desktop (docs/product/desktop.md#skill-catalogs): add a
 * catalog's index.json address, see each one's version and skills, refresh or remove it. Installing and updating
 * are approved in the app's own dialog; an update found in the background shows here as waiting.
 */
export function SkillCatalogs({ onChange }: { onChange: () => void }) {
  const t = useTranslations("settings.skillCatalogs");
  const [list, setList] = useState<Catalog[]>([]);
  const [url, setUrl] = useState("");
  const [s, setS] = useState<Status>({ status: "idle" });

  const load = useCallback(() => desktopCall<Catalog[]>("code:catalogs").then(setList, () => setList([])), []);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (key: string, fn: () => Promise<string>) => {
    if (s.status === "working") return;
    setS({ status: "working", url: key });
    try {
      setS({ status: "note", text: await fn() });
    } catch (e) {
      setS({ status: "error", text: message(e) });
    }
    await load();
    onChange();
  };
  const busy = s.status === "working";
  const summary = (c: Catalog) => (c.error ? c.error : c.pending ? t("summaryPending", { version: c.pending }) : t("summaryUpToDate", { count: c.skills.length }));

  return (
    <Row
      title={t("skillCatalogs")}
      hint={t("aTeamOrProject")}
      stack
    >
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          void act("new", async () => {
            const c = await desktopCall<Catalog>("code:catalog-add", { url });
            setUrl("");
            return c.error ? t("addedProblems", { error: c.error }) : t("installed", { count: c.skills.length, from: c.name || new URL(c.url).host });
          });
        }}
      >
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder={t("httpsExampleComSkills")}
          inputMode="url"
          aria-label={t("catalogAddress")}
          className={`${input} min-w-0 flex-1 font-mono text-[13px]`}
        />
        <button type="submit" disabled={busy || !url.trim()} className={secondaryBtn}>
          {busy && s.url === "new" ? t("checking") : t("addCatalog")}
        </button>
      </form>
      {(s.status === "note" || s.status === "error") && (
        <p role="status" className={`whitespace-pre-line text-sm ${s.status === "error" ? "text-danger" : "text-muted"}`}>
          {s.text}
        </p>
      )}
      {list.length > 0 && (
        <ul className="divide-y divide-border">
          {list.map((c) => (
            <li key={c.url} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {c.name || new URL(c.url).host} <span className="font-normal text-muted">{c.version ? t("v", { version: c.version }) : ""}</span>
                </p>
                <p className="truncate text-xs text-muted" title={c.url}>
                  {c.url}
                </p>
                <p className={`whitespace-pre-line text-sm leading-5 ${c.error ? "text-danger" : "text-muted"}`}>{summary(c)}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  className={secondaryBtn}
                  onClick={() =>
                    void act(c.url, async () => {
                      const r = await desktopCall<Catalog>("code:catalog-refresh", { url: c.url });
                      return r.version === c.version && !r.pending ? t("noChanges") : r.pending ? t("notUpdated") : t("updatedTo", { version: r.version ?? "" });
                    })
                  }
                >
                  {busy && s.url === c.url ? t("checking") : c.pending ? t("reviewUpdate") : t("refresh")}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={t("remove", { value: c.name || c.url })}
                  title={t("removeTheCatalogAnd")}
                  className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-danger"
                  onClick={() => {
                    if (!window.confirm(t("confirmRemove", { count: c.skills.length }))) return;
                    void act(c.url, async () => {
                      await desktopCall("code:catalog-remove", { url: c.url });
                      return "Removed.";
                    });
                  }}
                >
                  <TrashIcon size={15} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Row>
  );
}
