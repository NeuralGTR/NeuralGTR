"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { useDismiss } from "@/hooks/use-dismiss";
import { useRemoteCode, type CodeProject } from "@/lib/desktop/desktop-bridge";
import { type CodeSession } from "@/lib/agent/sessions";
import { sessionActivity } from "@/lib/agent/activity";
import { type SessionHit } from "@/lib/agent/session-search";
import { importSession, SessionFileError } from "@/lib/agent/session-export";
import {
  ArchiveIcon,
  BranchIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CloseIcon,
  CodeIcon,
  FolderIcon,
  GlobeIcon,
  MoreIcon,
  PlusIcon,
  ShieldIcon,
  TrashIcon,
  UploadIcon,
} from "@/components/ui/icons";

export function ProjectGroup(props: {
  project: CodeProject;
  active: boolean;
  sessions: CodeSession[];
  /** This project's archived sessions, listed under **Archived** (empty while searching: they show with the hits). */
  archived: CodeSession[];
  /** Search hits by session id, for the line under each title. */
  hits: Map<string, SessionHit>;
  running: Record<string, { pending: unknown } | undefined>;
  sessionId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (session: CodeSession) => void;
  onArchive: (session: CodeSession, archived: boolean) => void;
  /** A session read from an exported file (docs/product/code.md#exporting-and-importing-a-session). */
  onImport: (session: CodeSession) => void;
  onNewWorktree: () => void;
  onReveal: () => void;
  /** The editors installed here; the menu offers the first three. */
  editors: { id: string; name: string }[];
  onOpenEditor: (editor: string) => void;
  onAddFolder: () => void;
  onRemoveFolder: (folder: string) => void;
  /** Find a folder of the project that isn't there any more (`project.missing`). */
  onFindFolder: (folder: string) => void;
  onNetwork: (on: boolean) => void;
  /** The platform has a sandbox, so it can be turned on and off. */
  canSandbox: boolean;
  onSandbox: (on: boolean) => void;
  onRemove: () => void;
  onAutomations: () => void;
}) {
  const t = useTranslations("code.codeWorkspace");
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useDismiss(menu, () => setMenu(false), menuRef);
  const [showArchived, setShowArchived] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  const remote = useRemoteCode();
  const p = props.project;
  const importFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      props.onImport(importSession(await file.text(), p.id, Date.now()));
    } catch (e) {
      window.alert(e instanceof SessionFileError ? e.message : t("cantRead", { name: file.name }));
    }
  };
  // A lead's helper sessions sit indented under it (lib/agent/team.ts teamOrder).
  const row = (s: CodeSession, _k: number, list: readonly CodeSession[]) => (
    <div key={s.id} className={`group flex items-center rounded-lg ${s.id === props.sessionId ? "bg-hover" : "hover:bg-hover"} ${s.lead && list.some((x) => x.id === s.lead) ? "ml-4" : ""}`}>
      <SessionRow session={s} run={props.running[s.id]} hit={props.hits.get(s.id)} open={s.id === props.sessionId} onSelect={() => props.onSelect(s.id)} />
      <button
        type="button"
        onClick={() => props.onArchive(s, !s.archived)}
        aria-label={`${s.archived ? "Unarchive" : "Archive"} ${s.title}`}
        title={s.archived ? t("backToTheList") : t("archiveOutOfThe")}
        className="hidden size-7 items-center justify-center rounded-full text-muted group-hover:flex hover:text-foreground max-md:flex"
      >
        <ArchiveIcon size={14} />
      </button>
      <button
        type="button"
        onClick={() => props.onDelete(s)}
        aria-label={t("delete", { title: s.title })}
        className="mr-1 hidden size-7 items-center justify-center rounded-full text-muted group-hover:flex hover:text-foreground max-md:flex"
      >
        <TrashIcon size={14} />
      </button>
    </div>
  );
  return (
    <section className="mt-3">
      {/* New session and the project menu show on hover (always on phones, and while the menu is open). */}
      <div className="group flex items-center gap-1 px-3 py-1">
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-muted" title={[p.root, ...(p.folders ?? [])].join("\n")}>
          {p.folders?.length ? t("projectWithFolders", { name: p.name, count: p.folders.length }) : p.name}
        </span>
        {!!p.missing?.length && (
          <span className="shrink-0 rounded-full bg-[#d97706]/15 px-2 py-0.5 text-[11px] text-[#b45309] dark:text-[#fbbf24]" title={p.missing.join("\n")}>
            {t("folderMissingTag")}
          </span>
        )}
        <button
          type="button"
          onClick={props.onNew}
          aria-label={t("newSessionIn", { name: p.name })}
          title={t("newSession")}
          className="flex size-8 items-center justify-center rounded-full text-muted opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-hover hover:text-foreground max-md:opacity-100"
        >
          <PlusIcon size={15} />
        </button>
        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenu(!menu)}
            aria-label={t("options", { name: p.name })}
            aria-expanded={menu}
            className={`flex size-8 items-center justify-center rounded-full text-muted group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-hover hover:text-foreground max-md:opacity-100 ${menu ? "" : "opacity-0"}`}
          >
            <MoreIcon size={15} />
          </button>
          {menu && (
            <>
              <div role="menu" className="absolute right-0 z-20 mt-1 w-60 rounded-xl border border-border bg-background p-1 text-sm shadow-[var(--shadow-pop)]">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => (setMenu(false), props.onNewWorktree())}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                  title={t("theSessionGetsIts")}
                >
                  <BranchIcon size={15} /> {t("newSessionInA")}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => (setMenu(false), importInput.current?.click())}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                  title={t("aSessionSomeoneExported")}
                >
                  <UploadIcon size={15} /> {t("importASession")}
                </button>
                {!remote && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => (setMenu(false), props.onReveal())}
                    className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 hover:bg-hover"
                  >
                    <FolderIcon size={15} /> {t("showInFinder")}
                  </button>
                )}
                {!remote &&
                  props.editors.slice(0, 3).map((e) => (
                    <button
                      key={e.id}
                      type="button"
                      role="menuitem"
                      onClick={() => (setMenu(false), props.onOpenEditor(e.id))}
                      className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                    >
                      <CodeIcon size={15} /> {t("openInEditor", { editor: e.name })}
                    </button>
                  ))}
                {!remote &&
                  p.missing?.map((folder) => (
                    <button
                      key={folder}
                      type="button"
                      role="menuitem"
                      onClick={() => (setMenu(false), props.onFindFolder(folder))}
                      className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                      title={folder}
                    >
                      <FolderIcon size={15} /> <span className="min-w-0 truncate">{t("findFolderNamed", { name: folder.split(/[\\/]/).pop() ?? folder })}</span>
                    </button>
                  ))}
                {!remote && !p.scratch && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => (setMenu(false), props.onAddFolder())}
                    className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                    title={t("addFoldersHint")}
                  >
                    <PlusIcon size={15} /> {t("addFolders")}
                  </button>
                )}
                {!remote &&
                  p.folders?.map((folder) => (
                    <div key={folder} className="flex min-h-9 items-center gap-2 rounded-lg pr-1 pl-3 text-muted">
                      <FolderIcon size={15} />
                      <span className="min-w-0 flex-1 truncate text-xs" title={folder}>
                        {folder.split(/[\\/]/).pop()}
                      </span>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => (setMenu(false), props.onRemoveFolder(folder))}
                        aria-label={t("removeFolder", { folder })}
                        title={t("removeFolder", { folder })}
                        className="flex size-8 shrink-0 items-center justify-center rounded-full hover:bg-hover hover:text-foreground"
                      >
                        <CloseIcon size={13} />
                      </button>
                    </div>
                  ))}
                {!remote && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => (setMenu(false), props.onNetwork(!p.network))}
                    className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                  >
                    <GlobeIcon size={15} />
                    <span className="flex-1">{t("networkForCommands")}</span>
                    {p.network && <CheckIcon size={15} />}
                  </button>
                )}
                {props.canSandbox && !remote && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => (setMenu(false), props.onSandbox(p.sandbox !== true))}
                    className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                    title={t("onCommandsRunIn")}
                  >
                    <ShieldIcon size={15} />
                    <span className="flex-1">{t("sandboxForCommands")}</span>
                    {p.sandbox === true && <CheckIcon size={15} />}
                  </button>
                )}
                {!remote && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => (setMenu(false), props.onAutomations())}
                    className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                  >
                    <ClockIcon size={15} /> {t("automations")}
                  </button>
                )}
                {!remote && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => (setMenu(false), props.onRemove())}
                    className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-danger hover:bg-hover"
                  >
                    <TrashIcon size={15} /> {t("removeProject")}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      <input
        ref={importInput}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          void importFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {props.sessions.map(row)}
      {props.archived.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setShowArchived(!showArchived)}
            aria-expanded={showArchived}
            className="flex min-h-8 w-full items-center gap-1 px-3 text-xs text-muted hover:text-foreground"
          >
            <ChevronDownIcon size={12} className={showArchived ? "rotate-180" : ""} /> {t("archived", { length: props.archived.length })}
          </button>
          {showArchived && props.archived.map(row)}
        </>
      )}
    </section>
  );
}

/**
 * A session in the sidebar: its title and, while it runs or waits for you, what it is doing now
 * (lib/agent/activity.ts), so several sessions on one project can be followed at a glance.
 */
function SessionRow({
  session,
  run,
  hit,
  open,
  onSelect,
}: {
  session: CodeSession;
  run: { pending: unknown } | undefined;
  hit?: SessionHit;
  open: boolean;
  onSelect: () => void;
}) {
  const t = useTranslations("code.codeWorkspace");
  const waiting = !!run?.pending;
  const act = sessionActivity(session.items, session.todos, { running: !!run, waiting });
  const live = !!run || act.tone === "waiting";
  // Unread: a turn ended that you haven't opened yet.
  const dot = act.tone === "waiting" ? "bg-[#d97706]" : run ? "animate-pulse bg-accent" : session.unread && !open ? "bg-accent" : "";
  return (
    <button type="button" onClick={onSelect} className="flex min-h-9 min-w-0 flex-1 items-center gap-2 px-3 py-1 text-left text-sm">
      {dot ? <span className={`size-2 shrink-0 rounded-full ${dot}`} aria-hidden /> : null}
      <span className="flex min-w-0 flex-col">
        <span className={`truncate ${session.unread && !open && !live ? "font-medium" : ""}`}>
          {session.title}
          {session.unread && !open && !live && <span className="sr-only"> {t("new")}</span>}
        </span>
        {hit?.snippet && !live && (
          <span className="truncate text-xs text-muted">
            {hit.field === "file" ? t("changedPrefix") : ""}
            {hit.snippet}
          </span>
        )}
        {live && (
          <span className={`truncate text-xs ${act.tone === "waiting" ? "text-[#d97706]" : "text-muted"}`} aria-live="polite">
            {act.text}
          </span>
        )}
      </span>
    </button>
  );
}
