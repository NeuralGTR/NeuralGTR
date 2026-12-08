"use client";

import { useTranslations } from "next-intl";
import { useEffect, useReducer, useRef, useState } from "react";

import { codeCall, desktopDropFolders, type CodeProject, type PickedFolder } from "@/lib/desktop/desktop-bridge";
import { FOLDERS_CLOSED, canSaveFolders, foldersBusy, foldersError, foldersOf, foldersTransition } from "@/lib/agent/folders-machine";
import { secondaryBtn } from "@/components/chat/settings-controls";
import { CloseIcon, FolderIcon, PlusIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";

const primaryBtn = "min-h-10 rounded-full bg-foreground px-4 text-sm font-medium whitespace-nowrap text-background disabled:opacity-50";

/**
 * Open a project with one or more folders, or add folders to one (docs/product/desktop.md#projects-with-several-folders):
 * folders are added one at a time with **Add a folder…** or dropped from Finder or Explorer, no ⌘-click needed. The first
 * is the main folder. `project` null opens a new project.
 */
export function FoldersDialog({ open, project, onClose, onSaved }: { open: boolean; project: CodeProject | null; onClose: () => void; onSaved: (p: CodeProject) => void }) {
  const t = useTranslations("code.foldersDialog");
  const [state, dispatch] = useReducer(foldersTransition, FOLDERS_CLOSED);
  const attempt = useRef(0);
  const [over, setOver] = useState(false);

  useEffect(() => {
    dispatch(open ? { type: "open" } : { type: "close" });
  }, [open]);

  const add = async (pick: () => Promise<PickedFolder[]>) => {
    const id = ++attempt.current;
    dispatch({ type: "add", attempt: id });
    try {
      dispatch({ type: "added", attempt: id, folders: await pick() });
    } catch (e) {
      dispatch({ type: "failed", attempt: id, error: e instanceof Error ? e.message : String(e) });
    }
  };

  const save = async () => {
    const id = ++attempt.current;
    const folders = foldersOf(state).map((f) => f.id);
    dispatch({ type: "save", attempt: id });
    try {
      const p = project ? await codeCall<CodeProject>("code:add-folder", { project: project.id, folders }) : await codeCall<CodeProject>("code:add-project", { folders });
      dispatch({ type: "saved", attempt: id });
      onSaved(p);
    } catch (e) {
      dispatch({ type: "failed", attempt: id, error: e instanceof Error ? e.message : String(e) });
    }
  };

  if (state.status === "closed") return null;
  const folders = foldersOf(state);
  const busy = foldersBusy(state);
  const error = foldersError(state);

  return (
    <Modal open onClose={() => !busy && onClose()} title={project ? t("addTitle", { name: project.name }) : t("openTitle")} className="w-[min(34rem,calc(100vw-2rem))]">
      <div className="flex flex-col gap-4 px-6 pt-2 pb-6">
        <p className="text-sm text-muted">{project ? t("addIntro") : t("openIntro")}</p>
        <div
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            const files = [...e.dataTransfer.files];
            if (files.length && !busy) void add(() => desktopDropFolders(files));
          }}
          className={`flex flex-col gap-1 rounded-xl border border-dashed p-2 ${over ? "border-foreground bg-hover" : "border-border"}`}
        >
          {folders.length === 0 && <p className="px-2 py-4 text-center text-sm text-muted">{t("empty")}</p>}
          {folders.map((f, i) => (
            <div key={f.id} className="flex min-h-11 items-center gap-2 rounded-lg px-2 hover:bg-hover">
              <FolderIcon size={16} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">{f.name}</span>
                <span className="truncate text-xs text-muted" title={f.path}>
                  {f.path}
                </span>
              </span>
              {!project && i === 0 && folders.length > 1 && <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs text-muted">{t("main")}</span>}
              {!project && i > 0 && (
                <button type="button" disabled={busy} onClick={() => dispatch({ type: "main", id: f.id })} className="min-h-9 shrink-0 rounded-full px-2 text-xs text-muted hover:text-foreground">
                  {t("makeMain")}
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => dispatch({ type: "remove", id: f.id })}
                aria-label={t("remove", { name: f.name })}
                title={t("remove", { name: f.name })}
                className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-hover hover:text-foreground"
              >
                <CloseIcon size={14} />
              </button>
            </div>
          ))}
          <button type="button" disabled={busy} onClick={() => void add(() => codeCall<PickedFolder[]>("code:pick-folder"))} className={`${secondaryBtn} m-1 flex min-h-10 items-center justify-center gap-2`} data-autofocus>
            <PlusIcon size={15} /> {folders.length ? t("addAnother") : t("add")}
          </button>
          <p className="px-2 pb-1 text-center text-xs text-muted">{t("dropHint")}</p>
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={busy} onClick={onClose} className={`${secondaryBtn} min-h-10`}>
            {t("cancel")}
          </button>
          <button type="button" disabled={!canSaveFolders(state)} onClick={() => void save()} className={primaryBtn}>
            {project ? t("addButton", { count: folders.length }) : t("openButton", { count: folders.length })}
          </button>
        </div>
      </div>
    </Modal>
  );
}
