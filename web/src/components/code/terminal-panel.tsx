"use client";

import { useEffect, useRef, useState } from "react";

import type { CodeProject } from "@/lib/desktop/desktop-bridge";
import {
  cleanTerminalText,
  clearTerminal,
  closeTerminal,
  interruptTerminal,
  onTerminal,
  openTerminal,
  pushHistory,
  sendTerminalLine,
  trimOutput,
  type TerminalSnapshot,
} from "@/lib/agent/terminal";

const btn = "min-h-8 rounded-full px-3 text-xs text-muted transition-colors hover:bg-hover hover:text-foreground disabled:opacity-40";

/** Shown folder: from the project's own folder name on ("app/src"), else the full path. */
export function shortCwd(cwd: string, root: string): string {
  const base = root.replace(/\/+$/, "").split("/").pop() ?? "";
  if (!base) return cwd;
  if (cwd.endsWith(`/${base}`)) return base;
  const at = cwd.lastIndexOf(`/${base}/`);
  return at >= 0 ? cwd.slice(at + 1) : cwd;
}

/**
 * The Inspector's Terminal tab (docs/product/desktop.md#terminal): the project's sandboxed shell. One command per
 * line; while a command runs, typed lines go to its input. Ctrl+C stops the running command, Ctrl+L clears.
 * The agent can read what is here (read_terminal), never type into it.
 */
export function TerminalPanel({ project }: { project: CodeProject }) {
  const [term, setTerm] = useState<TerminalSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [line, setLine] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const at = useRef<number | null>(null);
  const out = useRef<HTMLPreElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    let live = true;
    const off = onTerminal((e) => {
      if (e.project !== project.id) return;
      setTerm((t) => (t ? { ...t, output: trimOutput(t.output + e.added), busy: e.busy, alive: e.alive, cwd: e.cwd, code: e.code } : t));
    });
    void openTerminal(project.id).then(
      (s) => live && setTerm(s),
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
      off();
    };
  }, [project.id]);

  // Follow new output unless the user scrolled up to read.
  useEffect(() => {
    const el = out.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [term?.output]);

  const run = async (f: () => Promise<unknown>) => {
    setError(null);
    try {
      await f();
    } catch (e) {
      setError((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Tool)?Error: /, ""));
    }
  };
  const send = () => {
    const l = line;
    setLine("");
    at.current = null;
    if (!term?.busy) setHistory((h) => pushHistory(h, l));
    stick.current = true;
    void run(() => sendTerminalLine(project.id, l));
  };
  const restart = () =>
    void run(async () => {
      await closeTerminal(project.id);
      setTerm(await openTerminal(project.id));
      box.current?.focus();
    });
  const clear = () =>
    void run(async () => {
      await clearTerminal(project.id);
      setTerm((t) => (t ? { ...t, output: "" } : t));
    });

  if (error && !term) return <p className="p-4 text-sm text-danger">{error}</p>;
  if (!term) return <p className="p-4 text-sm text-muted">Starting the terminal…</p>;
  const networkChanged = term.alive && term.network !== project.network;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-3 py-2">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted" title={term.cwd}>
          {shortCwd(term.cwd, project.root)}
        </span>
        {term.busy && term.alive && (
          <button type="button" onClick={() => void run(() => interruptTerminal(project.id))} className={btn} title="Stop the running command (Ctrl+C)">
            Stop command
          </button>
        )}
        <button type="button" onClick={clear} className={btn} title="Clear (Ctrl+L)" disabled={!term.alive}>
          Clear
        </button>
        <button type="button" onClick={restart} className={btn}>
          {term.alive ? "Restart" : "Start again"}
        </button>
      </div>
      {networkChanged && (
        <p className="shrink-0 border-b border-border px-4 py-2 text-xs text-muted">
          Network is now {project.network ? "on" : "off"} for this project. Restart the terminal to apply it.
        </p>
      )}
      <pre
        ref={out}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        onMouseUp={() => {
          if (!window.getSelection()?.toString()) box.current?.focus();
        }}
        aria-label="Terminal output"
        aria-live="polite"
        className="min-h-0 flex-1 overflow-auto px-4 py-3 font-mono text-[12.5px] leading-relaxed break-all whitespace-pre-wrap text-foreground"
      >
        {cleanTerminalText(term.output) || (
          <span className="text-muted">
            A shell in {project.name}, in the same sandbox as the agent&apos;s commands. Type a command and press Enter. The agent can read this
            terminal.
          </span>
        )}
      </pre>
      {error && <p className="shrink-0 px-4 pb-1 text-xs text-danger">{error}</p>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (term.alive) send();
        }}
        className="flex shrink-0 items-center gap-2 border-t border-border px-4 py-2.5"
      >
        <span aria-hidden className="font-mono text-sm text-muted">
          {term.busy ? "›" : "$"}
        </span>
        <input
          ref={box}
          value={line}
          onChange={(e) => setLine(e.target.value)}
          onKeyDown={(e) => {
            if (e.ctrlKey && e.key === "c" && !e.currentTarget.value.slice(e.currentTarget.selectionStart ?? 0, e.currentTarget.selectionEnd ?? 0)) {
              e.preventDefault();
              setLine("");
              if (term.busy) void run(() => interruptTerminal(project.id));
            } else if (e.ctrlKey && e.key === "l") {
              e.preventDefault();
              clear();
            } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !term.busy && history.length) {
              e.preventDefault();
              const i = at.current ?? history.length;
              const next = e.key === "ArrowUp" ? Math.max(0, i - 1) : Math.min(history.length, i + 1);
              at.current = next;
              setLine(history[next] ?? "");
            }
          }}
          disabled={!term.alive}
          autoFocus
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          enterKeyHint="send"
          aria-label={term.busy ? "Input for the running command" : "Command"}
          placeholder={!term.alive ? "The shell has ended" : term.busy ? "Input for the running command" : "Type a command"}
          className="min-h-9 min-w-0 flex-1 bg-transparent font-mono text-sm outline-none placeholder:text-muted"
        />
      </form>
    </div>
  );
}
