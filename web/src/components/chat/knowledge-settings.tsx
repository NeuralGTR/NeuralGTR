"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";

import { BookIcon, ChevronDownIcon, DownloadIcon, FileIcon, GlobeIcon, PlusIcon, RefreshIcon, TrashIcon } from "@/components/ui/icons";
import type { Knowledge } from "@/hooks/use-knowledge";
import { baseChars } from "@/lib/knowledge/knowledge";
import type { KnowledgeBase } from "@/types/chat";

import { Group, input, secondaryBtn, Switch } from "./settings-controls";

const iconBtn = "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground";
/** What a base reads: the same documents as a project's files (lib/chat/attachments.ts). */
const ACCEPT =
  ".zip,application/zip,.pdf,.docx,.xlsx,.txt,.md,.csv,.json,.jsonl,.yaml,.yml,.xml,.html,.py,.js,.ts,.tsx,.jsx,.java,.go,.rs,.c,.cpp,.h,.cs,.rb,.php,.sh,.sql,.swift,.kt,text/*,application/pdf,application/json";
/** Documents listed at first; a folder can bring hundreds. */
const SHOWN = 50;

/** Settings → Knowledge: every knowledge base, what is in it and where it is kept (docs/product/web.md#knowledge-bases). */
export function KnowledgeSettings({ knowledge, signedIn }: { knowledge: Knowledge; signedIn: boolean }) {
  const t = useTranslations("settings.knowledge");
  const [name, setName] = useState("");
  const [open, setOpen] = useState<string | null>(knowledge.bases.length === 1 ? knowledge.bases[0].id : null);
  const importInput = useRef<HTMLInputElement>(null);

  return (
    <>
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const id = knowledge.create(name);
          if (id) setOpen(id);
          setName("");
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={t("namePlaceholder")} aria-label={t("newName")} className={input} />
        <div className="flex gap-2">
          <button type="submit" disabled={!name.trim()} className={`${secondaryBtn} inline-flex items-center gap-1 disabled:opacity-40`}>
            <PlusIcon size={15} /> {t("create")}
          </button>
          <button type="button" onClick={() => importInput.current?.click()} title={t("importHint")} className={secondaryBtn}>
            {t("import")}
          </button>
          <input
            ref={importInput}
            type="file"
            hidden
            accept=".json,application/json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void knowledge.importFile(file);
              e.target.value = "";
            }}
          />
        </div>
      </form>
      {knowledge.error && (
        <p role="alert" className="px-1 text-sm text-danger">
          {knowledge.error}
        </p>
      )}
      {signedIn && knowledge.syncError && <p className="px-1 text-sm text-danger">{t("syncError", { error: knowledge.syncError })}</p>}
      {signedIn && knowledge.missing > 0 && <p className="px-1 text-sm text-muted">{t("arriving", { count: knowledge.missing })}</p>}
      {knowledge.bases.length ? (
        knowledge.bases.map((b) => (
          <Group key={b.id}>
            <Base base={b} knowledge={knowledge} signedIn={signedIn} open={open === b.id} onToggle={() => setOpen((o) => (o === b.id ? null : b.id))} />
          </Group>
        ))
      ) : (
        <p className="px-1 text-sm text-muted">{t("empty")}</p>
      )}
    </>
  );
}

function Base({ base, knowledge, signedIn, open, onToggle }: { base: KnowledgeBase; knowledge: Knowledge; signedIn: boolean; open: boolean; onToggle: () => void }) {
  const t = useTranslations("settings.knowledge");
  const format = useFormatter();
  const [link, setLink] = useState("");
  const [all, setAll] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const reading = knowledge.reading[base.id] ?? 0;
  const list = all ? base.sources : base.sources.slice(0, SHOWN);
  // "Keep in my account" off while signed in, or signed out: it is on this device only.
  const kept = base.sync ? t("inAccount") : t("onDevice");

  return (
    <div className="flex flex-col">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-14 items-center gap-3 py-3 text-left">
        <BookIcon size={18} className="shrink-0 text-muted" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{base.name}</span>
          <span className="block text-xs text-muted">{t("summary", { count: base.sources.length, words: Math.round(baseChars(base) / 6), kept })}</span>
        </span>
        <ChevronDownIcon size={16} className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="flex flex-col gap-4 border-t border-border py-4">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => files.current?.click()} className={secondaryBtn}>
              {t("addFiles")}
            </button>
            <FolderButton onPick={(picked) => void knowledge.addFiles(base.id, picked)}>{t("addFolder")}</FolderButton>
            <input
              ref={files}
              type="file"
              multiple
              hidden
              accept={ACCEPT}
              onChange={(e) => {
                void knowledge.addFiles(base.id, Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
            <form
              className="flex min-w-0 flex-1 basis-60 gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!link.trim()) return;
                void knowledge.addLink(base.id, link);
                setLink("");
              }}
            >
              <input value={link} onChange={(e) => setLink(e.target.value)} inputMode="url" placeholder={t("linkPlaceholder")} aria-label={t("linkLabel")} className={`${input} min-w-0 py-2`} />
              <button type="submit" disabled={!link.trim()} className={`${secondaryBtn} disabled:opacity-40`}>
                {t("addLink")}
              </button>
            </form>
          </div>
          {reading > 0 && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted">
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-muted border-t-transparent" />
              {t("reading", { count: reading })}
            </p>
          )}
          {base.sources.length > 0 && (
            <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
              {list.map((s) => (
                <li key={s.id} className="flex items-center gap-2 py-1 pr-1 pl-3">
                  {s.kind === "link" ? <GlobeIcon size={15} className="shrink-0 text-muted" /> : <FileIcon size={15} className="shrink-0 text-muted" />}
                  <span className="min-w-0 flex-1 py-1">
                    <span className="block truncate text-sm" title={s.url ?? s.path ?? s.name}>
                      {s.path ?? s.name}
                    </span>
                    <span className="block truncate text-xs text-muted">
                      {s.kind === "link"
                        ? t("linkDetail", { host: URL.parse(s.url!)?.hostname ?? s.url!, date: format.dateTime(s.addedAt, { dateStyle: "medium" }) })
                        : t("fileDetail", { words: Math.round(s.chars / 6) })}
                      {s.cut && ` · ${t("cut")}`}
                    </span>
                  </span>
                  {s.kind === "link" && (
                    <button type="button" onClick={() => void knowledge.addLink(base.id, s.url!)} aria-label={t("readAgain", { name: s.name })} title={t("readAgainTitle")} className={iconBtn}>
                      <RefreshIcon size={15} />
                    </button>
                  )}
                  <button type="button" onClick={() => knowledge.removeSource(base.id, s.id)} aria-label={t("removeSource", { name: s.name })} title={t("removeTitle")} className={iconBtn}>
                    <TrashIcon size={15} />
                  </button>
                </li>
              ))}
              {list.length < base.sources.length && (
                <li>
                  <button type="button" onClick={() => setAll(true)} className="w-full px-3 py-2.5 text-left text-sm text-muted hover:text-foreground">
                    {t("showAll", { count: base.sources.length })}
                  </button>
                </li>
              )}
            </ul>
          )}
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t("name")}
            <input key={base.name} defaultValue={base.name} maxLength={80} onBlur={(e) => knowledge.rename(base.id, e.target.value)} className={input} />
          </label>
          <div className="flex items-center justify-between gap-6">
            <div className="min-w-0">
              <p className="text-sm font-medium">{t("keepInAccount")}</p>
              <p className="mt-0.5 text-[13px] leading-5 text-muted">{signedIn ? t("keepInAccountHint") : t("signInToKeep")}</p>
            </div>
            {signedIn && <Switch checked={!!base.sync} onChange={(v) => knowledge.setSync(base.id, v)} label={t("keepInAccount")} />}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" onClick={() => void knowledge.exportFile(base.id)} disabled={!base.sources.length} title={t("exportHint")} className={`${secondaryBtn} inline-flex items-center gap-1.5 disabled:opacity-40`}>
              <DownloadIcon size={15} /> {t("export")}
            </button>
            <button type="button" onClick={() => (confirm ? knowledge.remove(base.id) : setConfirm(true))} className="rounded-full px-3.5 py-2 text-sm text-danger hover:bg-hover">
              {confirm ? t("confirmDelete") : t("delete")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Picks a whole folder. Phones have no folder picker, so there the button isn't shown. */
function FolderButton({ onPick, children }: { onPick: (files: File[]) => void; children: ReactNode }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" onClick={() => ref.current?.click()} className={`${secondaryBtn} pointer-coarse:hidden`}>
        {children}
      </button>
      <input
        ref={(el) => {
          ref.current = el;
          // Not in React's types: the picker takes a folder.
          if (el) el.webkitdirectory = true;
        }}
        type="file"
        hidden
        onChange={(e) => {
          onPick(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
    </>
  );
}
