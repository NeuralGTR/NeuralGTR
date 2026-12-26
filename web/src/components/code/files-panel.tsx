"use client";

import dynamic from "next/dynamic";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";

import { canOpen, displayPath, folderEntries, withFolders, type ChangedFile } from "@/lib/agent/files";
import { codeCall, isRemoteCode, useRemoteCode, type CodeProject } from "@/lib/desktop/desktop-bridge";
import { FileIcon, FolderIcon, RefreshIcon, SearchIcon } from "@/components/ui/icons";

// Loaded with the first file that is previewed.
const FilePreview = dynamic(() => import("./file-preview").then((m) => m.FilePreview), { ssr: false });

/** The most rows shown at once: more would hold the page up. The filter looks through all of them. */
const ROWS = 1000;

const smallBtn = "min-h-8 shrink-0 rounded-full px-2.5 text-xs text-muted hover:bg-hover hover:text-foreground";

/** Show a file (or, with no path, the project folder) in Finder / Explorer. */
// Finder and the desktop's apps are on the computer, not here: from a paired browser these do nothing (docs/product/remote.md).
export const reveal = (project: CodeProject, path?: string) =>
  isRemoteCode() ? Promise.resolve() : codeCall("code:reveal", { project: project.id, ...(path ? { path } : {}) });
/** Open a page, image, PDF or text file in its default app (index.html in the browser). */
export const openFile = (project: CodeProject, path: string) => codeCall("code:open", { project: project.id, path });

/** Open / Show in Finder for one file, with errors shown in place. */
export function FileActions({ project, path }: { project: CodeProject; path: string }) {
  const t = useTranslations("code.filesPanel");
  const [error, setError] = useState<string | null>(null);
  const remote = useRemoteCode();
  const run = (p: Promise<unknown>) => {
    setError(null);
    p.catch((e: Error) => setError(e.message));
  };
  if (remote) return null;
  return (
    <>
      {error && <span className="min-w-0 truncate text-xs text-danger" title={error}>{error}</span>}
      {canOpen(path) && (
        <button type="button" className={smallBtn} onClick={() => run(openFile(project, path))}>
          {t("open")}
        </button>
      )}
      <button type="button" className={smallBtn} onClick={() => run(reveal(project, path))}>
        {t("showInFinder")}
      </button>
    </>
  );
}

/**
 * Every file in the project, with where the folder is on disk (docs/product/code.md#where-your-files-are).
 * A click on a file previews it here (`preview`, kept by the session so a turn's file list can open one too); pages,
 * images, PDFs and text also open in their default app; anything can be shown in Finder. Shown in the Inspector's
 * Files tab; `version` changes when the session does, so new files appear.
 */
export function FilesList({ project, version, preview, onPreview }: { project: CodeProject; version: number; preview: string | null; onPreview: (path: string | null) => void }) {
  const t = useTranslations("code.filesPanel");
  const remote = useRemoteCode();
  const [paths, setPaths] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  const load = useCallback(() => {
    codeCall<string[]>("code:files", { project: project.id }).then(
      (files) => {
        setPaths(withFolders(files));
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
  }, [project.id]);
  useEffect(load, [load, version]);

  const dirs = useMemo(() => folderEntries(paths ?? []), [paths]);
  const q = filter.trim().toLowerCase();
  const shown = (paths ?? []).filter((p) => !q || p.toLowerCase().includes(q));
  const fileCount = (paths ?? []).filter((p) => !dirs.has(p)).length;

  // The list stays mounted behind a preview, so going back finds the filter and the place in it.
  return (
    <>
      {preview && !remote && <FilePreview key={preview} project={project} path={preview} version={version} onBack={() => onPreview(null)} />}
      <div className={preview && !remote ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <FolderIcon size={18} className="shrink-0 text-muted" />
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted">{t("projectFolder", { hasCount: String(!!paths), count: fileCount })}</p>
            <p className="font-mono text-[13px] break-all" title={project.root}>
              {displayPath(project.root)}
            </p>
          </div>
          {!remote && (
            <button type="button" onClick={() => void reveal(project)} className="min-h-9 shrink-0 rounded-full border border-border px-3 text-sm hover:bg-hover">
              {t("showInFinder")}
            </button>
          )}
        </div>
        <div className="flex items-center gap-2 border-b border-border px-3 py-2">
          <SearchIcon size={14} className="ml-1 shrink-0 text-muted" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("filterFiles")}
            aria-label={t("filterFiles")}
            className="min-h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
          />
          <button type="button" onClick={load} aria-label={t("reloadFiles")} title={t("reload")} className="flex size-8 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground">
            <RefreshIcon size={14} />
          </button>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto py-1">
          {error && <li className="p-4 text-sm text-danger">{error}</li>}
          {paths === null && !error && <li className="p-4 text-sm text-muted">{t("loading")}</li>}
          {paths?.length === 0 && <li className="p-4 text-sm text-muted">{t("noFilesYetThe")}</li>}
          {paths && paths.length > 0 && !shown.length && <li className="p-4 text-sm text-muted">{t("noFilesMatch")}</li>}
          {shown.slice(0, ROWS).map((p) => {
            const depth = q ? 0 : p.split("/").length - 1;
            const isDir = dirs.has(p);
            const Icon = isDir ? FolderIcon : FileIcon;
            return (
              <li key={p} className="group flex min-h-9 items-center gap-2 pr-2 hover:bg-hover" style={{ paddingLeft: 16 + depth * 14 }}>
                <Icon size={14} className="shrink-0 text-muted" />
                <FileName path={p} label={q ? p : (p.split("/").pop() ?? p)} onPreview={isDir || remote ? undefined : onPreview} />
                {!isDir && <FileActions project={project} path={p} />}
              </li>
            );
          })}
          {shown.length > ROWS && <li className="p-4 text-sm text-muted">{t("moreFiles", { count: shown.length - ROWS })}</li>}
        </ul>
      </div>
    </>
  );
}

/** A file's name; a button that previews it where there is a preview (a paired browser has none). */
function FileName({ path, label, onPreview }: { path: string; label: string; onPreview?: (path: string) => void }) {
  const t = useTranslations("code.filesPanel");
  const look = "min-w-0 flex-1 truncate font-mono text-[13px]";
  if (!onPreview) {
    return (
      <span className={look} title={path}>
        {label}
      </span>
    );
  }
  return (
    <button type="button" className={`${look} min-h-9 text-left hover:underline`} title={path} aria-label={t("previewFile", { name: path })} onClick={() => onPreview(path)}>
      {label}
    </button>
  );
}

/**
 * After a turn: the files it created or changed, where they are, and a way to open them. Earlier turns show
 * `folded`: one line that opens to the same list, so the history keeps every turn's files without the noise.
 */
export function TurnFiles({ project, files, onPreview, folded = false }: { project: CodeProject; files: ChangedFile[]; onPreview: (path: string) => void; folded?: boolean }) {
  const t = useTranslations("code.filesPanel");
  const format = useFormatter();
  const remote = useRemoteCode();
  if (folded) {
    return (
      <details className="group rounded-xl border border-border">
        <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 px-3 text-sm text-muted hover:text-foreground">
          <FileIcon size={14} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {t("filesChanged", { count: files.length })}
            <span className="font-mono text-[13px]">{format.list(files.map((f) => f.path.split("/").pop() ?? f.path), "unit")}</span>
          </span>
          <span className="shrink-0 text-xs group-open:hidden">{t("show")}</span>
          <span className="hidden shrink-0 text-xs group-open:inline">{t("hide")}</span>
        </summary>
        <FileList project={project} files={files} onPreview={onPreview} />
      </details>
    );
  }
  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <div className="flex items-center gap-2 border-b border-border bg-surface px-3 py-2">
        <FolderIcon size={15} className="shrink-0 text-muted" />
        <p className="min-w-0 flex-1 truncate text-sm">
          {t("filesSavedIn", { count: files.length })} <span className="font-mono text-[13px]" title={project.root}>{displayPath(project.root)}</span>
        </p>
        {!remote && (
          <button type="button" className={smallBtn} onClick={() => void reveal(project)}>
            {t("showFolder")}
          </button>
        )}
      </div>
      <FileList project={project} files={files} onPreview={onPreview} />
    </div>
  );
}

function FileList({ project, files, onPreview }: { project: CodeProject; files: ChangedFile[]; onPreview: (path: string) => void }) {
  const t = useTranslations("code.filesPanel");
  const remote = useRemoteCode();
  return (
    <ul>
      {files.map((f) => (
        <li key={f.path} className="flex min-h-10 items-center gap-2 px-3">
          <FileIcon size={14} className="shrink-0 text-muted" />
          <FileName path={f.path} label={f.path} onPreview={remote ? undefined : onPreview} />
          <span className="shrink-0 text-xs text-muted">{f.created ? t("new") : t("changed2")}</span>
          <FileActions project={project} path={f.path} />
        </li>
      ))}
    </ul>
  );
}
