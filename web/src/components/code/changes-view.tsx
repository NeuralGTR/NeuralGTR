"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { splitUnifiedDiff } from "@/lib/agent/diff";
import { visible } from "@/lib/agent/visible";
import {
  codeCall,
  type CodeProject,
  type ToolRunResult,
} from "@/lib/desktop/desktop-bridge";
import { RefreshIcon } from "@/components/ui/icons";

import { UnifiedDiff } from "./diff-view";

/**
 * Review a session's changes (docs/product/code.md#undo-and-review): every file changed since the
 * session's first checkpoint, undo all of it, or commit with the user's own message. The agent never
 * commits by itself; only this button does. Shown in the Inspector's Changes tab (inspector.tsx); `version`
 * changes when the session does, so the list reloads after each edit.
 */
export function ChangesView({
  project,
  since,
  onUndoAll,
  version,
}: {
  project: CodeProject;
  since: string | null;
  onUndoAll: () => Promise<void>;
  version: number;
}) {
  const t = useTranslations("code.changesView");
  const [diff, setDiff] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [isRepo, setIsRepo] = useState(false);
  const [openFile, setOpenFile] = useState<string | null>(null);

  const load = () => {
    const get = since
      ? codeCall<string>("code:diff-since", {
          project: project.id,
          id: since,
        })
      : codeCall<ToolRunResult>("code:tool", {
          project: project.id,
          name: "git_diff",
          args: { everything: true },
        }).then((r) => r.output);
    get.then(
      (d) => {
        setDiff(d);
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
    codeCall<ToolRunResult>("code:tool", {
      project: project.id,
      name: "git_status",
      args: {},
    }).then(
      (r) => setIsRepo(!r.output.includes("not a git repository")),
      () => setIsRepo(false),
    );
  };
  useEffect(load, [project.id, since, version]);

  const files = diff ? splitUnifiedDiff(diff) : [];

  const commit = async () => {
    setBusy(true);
    setNote(null);
    try {
      const r = await codeCall<ToolRunResult>("code:commit", {
        project: project.id,
        message,
      });
      setNote(r.exitCode === 0 ? t("committed") : r.output);
      if (r.exitCode === 0) setMessage("");
      load();
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
        <p className="flex-1 text-xs text-muted">
          {since ? t("everyFileChangedIn") : t("uncommittedChanges")}
          {files.length > 0 && ` · ${t("files", { count: files.length })}`}
        </p>
        <button
          type="button"
          onClick={load}
          aria-label={t("reloadChanges")}
          title={t("reload")}
          className="flex size-8 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
        >
          <RefreshIcon size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {error && <p className="p-4 text-sm text-danger">{error}</p>}
        {diff === null && !error && (
          <p className="p-4 text-sm text-muted">{t("loading")}</p>
        )}
        {diff !== null && !files.length && (
          <p className="p-4 text-sm text-muted">{t("noChanges")}</p>
        )}
        {files.map((f) => (
          <div key={f.path} className="border-b border-border">
            <button
              type="button"
              onClick={() => setOpenFile(openFile === f.path ? null : f.path)}
              className="flex min-h-11 w-full items-center gap-3 px-4 text-left text-sm hover:bg-hover"
            >
              <span className="min-w-0 flex-1 truncate font-mono text-[13px]">
                {visible(f.path)}
              </span>
              <span className="font-mono text-xs">
                <span className="text-[#16a34a]">+{f.added}</span>{" "}
                <span className="text-danger">-{f.removed}</span>
              </span>
            </button>
            {openFile === f.path && (
              <div className="bg-surface">
                <UnifiedDiff text={f.text} path={f.path} />
              </div>
            )}
          </div>
        ))}
      </div>
      <footer className="flex flex-col gap-3 border-t border-border p-4">
        {note && (
          <p className="text-sm text-muted whitespace-pre-wrap">{note}</p>
        )}
        {isRepo && (
          <div className="flex gap-2 max-sm:flex-col">
            <input
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={t("commitMessage")}
              className="min-h-11 flex-1 rounded-full border border-border bg-transparent px-4 text-sm outline-none focus:border-foreground/40"
            />
            <button
              type="button"
              disabled={busy || !message.trim()}
              onClick={() => void commit()}
              className="min-h-11 rounded-full bg-accent px-5 text-sm font-medium text-accent-foreground disabled:opacity-40"
            >
              {t("commitAll")}
            </button>
          </div>
        )}
        {since && files.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              if (
                !window.confirm(
                  t("confirmUndoAll"),
                )
              )
                return;
              setBusy(true);
              await onUndoAll().catch((e: Error) => setNote(e.message));
              setBusy(false);
              load();
            }}
            className="min-h-11 self-start rounded-full px-4 text-sm text-danger hover:bg-hover"
          >
            {t("undoAllChangesIn")}
          </button>
        )}
      </footer>
    </div>
  );
}
