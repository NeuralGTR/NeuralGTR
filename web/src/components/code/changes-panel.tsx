"use client";

import { useEffect, useState } from "react";

import { splitUnifiedDiff } from "@/lib/agent/diff";
import { desktopCall, type CodeProject, type ToolRunResult } from "@/lib/desktop/desktop-bridge";
import { CloseIcon } from "@/components/ui/icons";

import { UnifiedDiff } from "./diff-view";

/**
 * Review a session's changes (docs/product/desktop.md#undo-and-review): every file changed since the
 * session's first checkpoint, undo all of it, or commit with the user's own message. The agent never
 * commits by itself; only this button does.
 */
export function ChangesPanel({
  project,
  since,
  onUndoAll,
  onClose,
}: {
  project: CodeProject;
  since: string | null;
  onUndoAll: () => Promise<void>;
  onClose: () => void;
}) {
  const [diff, setDiff] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [isRepo, setIsRepo] = useState(false);
  const [openFile, setOpenFile] = useState<string | null>(null);

  const load = () => {
    const get = since
      ? desktopCall<string>("code:diff-since", {
          project: project.id,
          id: since,
        })
      : desktopCall<ToolRunResult>("code:tool", {
          project: project.id,
          name: "git_diff",
          args: {},
        }).then((r) => r.output);
    get.then(
      (d) => {
        setDiff(d);
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
    desktopCall<ToolRunResult>("code:tool", {
      project: project.id,
      name: "git_status",
      args: {},
    }).then(
      (r) => setIsRepo(!r.output.includes("not a git repository")),
      () => setIsRepo(false),
    );
  };
  useEffect(load, [project.id, since]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const files = diff ? splitUnifiedDiff(diff) : [];

  const commit = async () => {
    setBusy(true);
    setNote(null);
    try {
      const r = await desktopCall<ToolRunResult>("code:commit", {
        project: project.id,
        message,
      });
      setNote(r.exitCode === 0 ? "Committed." : r.output);
      if (r.exitCode === 0) setMessage("");
      load();
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-[var(--overlay)]" onClick={onClose}>
      <aside
        role="dialog"
        aria-label="Changes"
        className="flex h-full w-full max-w-3xl flex-col border-l border-border bg-background shadow-[var(--shadow)]"
        onClick={(e) => e.stopPropagation()}
      >
        <header data-titlebar="panel" className="flex h-16 shrink-0 items-center gap-3 border-b border-border px-4">
          <h2 className="flex-1 font-semibold">{since ? "Changes in this session" : "Uncommitted changes"}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
          >
            <CloseIcon size={18} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {error && <p className="p-4 text-sm text-danger">{error}</p>}
          {diff === null && !error && <p className="p-4 text-sm text-muted">Loading…</p>}
          {diff !== null && !files.length && <p className="p-4 text-sm text-muted">No changes.</p>}
          {files.map((f) => (
            <div key={f.path} className="border-b border-border">
              <button
                type="button"
                onClick={() => setOpenFile(openFile === f.path ? null : f.path)}
                className="flex min-h-11 w-full items-center gap-3 px-4 text-left text-sm hover:bg-hover"
              >
                <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{f.path}</span>
                <span className="font-mono text-xs">
                  <span className="text-[#16a34a]">+{f.added}</span> <span className="text-danger">-{f.removed}</span>
                </span>
              </button>
              {openFile === f.path && (
                <div className="bg-surface">
                  <UnifiedDiff text={f.text} />
                </div>
              )}
            </div>
          ))}
        </div>
        <footer className="flex flex-col gap-3 border-t border-border p-4">
          {note && <p className="text-sm text-muted whitespace-pre-wrap">{note}</p>}
          {isRepo && (
            <div className="flex gap-2 max-sm:flex-col">
              <input
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Commit message"
                className="min-h-11 flex-1 rounded-full border border-border bg-transparent px-4 text-sm outline-none focus:border-foreground/40"
              />
              <button
                type="button"
                disabled={busy || !message.trim()}
                onClick={() => void commit()}
                className="min-h-11 rounded-full bg-accent px-5 text-sm font-medium text-accent-foreground disabled:opacity-40"
              >
                Commit all
              </button>
            </div>
          )}
          {since && files.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                if (!window.confirm("Undo every change made in this session? Files go back to how they were before its first message.")) return;
                setBusy(true);
                await onUndoAll().catch((e: Error) => setNote(e.message));
                setBusy(false);
                load();
              }}
              className="min-h-11 self-start rounded-full px-4 text-sm text-danger hover:bg-hover"
            >
              Undo all changes in this session
            </button>
          )}
        </footer>
      </aside>
    </div>
  );
}
