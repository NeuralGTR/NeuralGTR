"use client";

import { useReducer, useRef, useState } from "react";

import { BranchIcon, RefreshIcon } from "@/components/ui/icons";
import {
  worktreeBusy,
  worktreeError,
  worktreeInfo,
  worktreeNote,
  worktreeSummary,
  worktreeTransition,
  type WorktreeAction,
  type WorktreeInfo,
} from "@/lib/agent/worktree-machine";
import { desktopCall, type CodeProject } from "@/lib/desktop/desktop-bridge";

/** Long enough for a merge of a big branch; past it the menu says so instead of spinning on. */
const CALL_TIMEOUT_MS = 120_000;

function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("The desktop app didn't answer in time.")), CALL_TIMEOUT_MS)));
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/**
 * The branch of a session that works in its own worktree (docs/product/desktop.md#worktrees), in the session's header:
 * its status, **Merge into <base>** and **Remove worktree**. `running`: the session's turn is running, so merging
 * and removing wait.
 */
export function WorktreeMenu({ worktree, running, onRemoved }: { worktree: CodeProject; running: boolean; onRemoved: () => void }) {
  const [open, setOpen] = useState(false);
  const [state, dispatch] = useReducer(worktreeTransition, { status: "idle" });
  const attempt = useRef(0);

  const call = (action: WorktreeAction, work: (id: number) => Promise<void>) => {
    const id = ++attempt.current;
    dispatch({ type: "start", attempt: id, action });
    work(id).catch((e: unknown) => dispatch({ type: "error", attempt: id, error: e instanceof Error ? e.message : String(e) }));
  };
  const status = (id: number) =>
    withTimeout(desktopCall<WorktreeInfo>("code:worktree-status", { project: worktree.id })).then((info) => dispatch({ type: "status", attempt: id, info }));
  const refresh = () => call("status", status);
  const merge = () =>
    call("merge", async (id) => {
      const r = await withTimeout(desktopCall<{ output: string }>("code:worktree-merge", { project: worktree.id }));
      dispatch({ type: "merged", attempt: id, note: r.output });
      await status(id);
    });
  const remove = () => {
    const keep = `The branch ${worktree.branch} is kept, so its commits aren't lost.`;
    if (!window.confirm(`Remove this session's worktree folder? ${keep}`)) return;
    call("remove", async (id) => {
      try {
        await withTimeout(desktopCall("code:worktree-remove", { project: worktree.id, force: false }));
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (!/uncommitted/.test(msg) || !window.confirm(`The worktree has uncommitted changes. Remove it and throw them away? ${keep}`)) throw e;
        await withTimeout(desktopCall("code:worktree-remove", { project: worktree.id, force: true }));
      }
      dispatch({ type: "removed", attempt: id });
      onRemoved();
    });
  };
  // The status, fresh each time the menu opens.
  const toggle = () => {
    if (!open) refresh();
    setOpen(!open);
  };

  const busy = worktreeBusy(state);
  const info = worktreeInfo(state);
  const error = worktreeError(state);
  const note = worktreeNote(state);
  const base = worktree.baseBranch ?? "its branch";
  const btn = "flex min-h-10 w-full items-center justify-center rounded-full px-4 text-sm font-medium disabled:opacity-40";

  return (
    <div className="relative min-w-0">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        title={`This session works in its own worktree, on ${worktree.branch}`}
        className="flex min-h-7 max-w-full items-center gap-1 rounded-full bg-hover px-2 text-xs text-muted hover:text-foreground"
      >
        <BranchIcon size={12} className="shrink-0" />
        <span className="truncate font-mono">{worktree.branch}</span>
      </button>
      {open && (
        <>
          <button type="button" aria-label="Close menu" className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
          <div
            role="dialog"
            aria-label="Worktree"
            className="fixed inset-x-4 top-16 z-20 rounded-xl border border-border bg-background p-3 text-sm shadow-[var(--shadow-pop)] sm:absolute sm:inset-x-auto sm:top-auto sm:left-0 sm:mt-1 sm:w-80"
          >
            <div className="flex items-start gap-2">
              <p className="min-w-0 flex-1 text-muted">
                Its own checkout on <span className="font-mono text-foreground">{worktree.branch}</span>, from <span className="font-mono text-foreground">{base}</span>.
              </p>
              <button type="button" onClick={refresh} disabled={!!busy} aria-label="Refresh" className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover disabled:opacity-40">
                <RefreshIcon size={14} className={busy === "status" ? "animate-spin" : ""} />
              </button>
            </div>
            <p className="mt-2 min-h-5" aria-live="polite">
              {info ? worktreeSummary(info) : busy ? <span className="shimmer-text">Checking…</span> : null}
            </p>
            {note && <p className="mt-2 text-xs whitespace-pre-wrap text-muted">{note}</p>}
            {error && <p className="mt-2 text-xs text-danger">{error}</p>}
            {running && <p className="mt-2 text-xs text-muted">Merging and removing wait until the session&apos;s turn ends.</p>}
            <div className="mt-3 flex flex-col gap-2">
              <button type="button" onClick={merge} disabled={!!busy || running} className={`${btn} bg-foreground text-background`}>
                {busy === "merge" ? "Merging…" : `Merge into ${base}`}
              </button>
              <button type="button" onClick={remove} disabled={!!busy || running} className={`${btn} border border-border text-danger hover:bg-hover`}>
                {busy === "remove" ? "Removing…" : "Remove worktree"}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
