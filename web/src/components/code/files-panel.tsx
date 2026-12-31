"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";

import { displayPath, folderEntries, withFolders, type ChangedFile } from "@/lib/agent/files";
import { codeCall, type CodeProject } from "@/lib/desktop/desktop-bridge";
import { FileIcon, FolderIcon, RefreshIcon, SearchIcon } from "@/components/ui/icons";

/** The most rows shown at once: more would hold the page up. The filter looks through all of them. */
const ROWS = 1000;

/**
 * Every file in the project, with where the folder is on disk (docs/product/code.md#where-your-files-are).
 * Names only: the files are on the paired computer (docs/product/remote.md). Shown in the Inspector's Files tab;
 * `version` changes when the session does, so new files appear.
 */
export function FilesList({ project, version }: { project: CodeProject; version: number }) {
  const t = useTranslations("code.filesPanel");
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

  return (
    <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <FolderIcon size={18} className="shrink-0 text-muted" />
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted">{t("projectFolder", { hasCount: String(!!paths), count: fileCount })}</p>
            <p className="font-mono text-[13px] break-all" title={project.root}>
              {displayPath(project.root)}
            </p>
          </div>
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
                <span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={p}>
                  {q ? p : (p.split("/").pop() ?? p)}
                </span>
              </li>
            );
          })}
          {shown.length > ROWS && <li className="p-4 text-sm text-muted">{t("moreFiles", { count: shown.length - ROWS })}</li>}
        </ul>
    </div>
  );
}

/**
 * After a turn: the files it created or changed, and where they are. Earlier turns show
 * `folded`: one line that opens to the same list, so the history keeps every turn's files without the noise.
 */
export function TurnFiles({ project, files, folded = false }: { project: CodeProject; files: ChangedFile[]; folded?: boolean }) {
  const t = useTranslations("code.filesPanel");
  const format = useFormatter();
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
        <FileList files={files} />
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
      </div>
      <FileList files={files} />
    </div>
  );
}

function FileList({ files }: { files: ChangedFile[] }) {
  const t = useTranslations("code.filesPanel");
  return (
    <ul>
      {files.map((f) => (
        <li key={f.path} className="flex min-h-10 items-center gap-2 px-3">
          <FileIcon size={14} className="shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={f.path}>
            {f.path}
          </span>
          <span className="shrink-0 text-xs text-muted">{f.created ? t("new") : t("changed2")}</span>
        </li>
      ))}
    </ul>
  );
}
