"use client";

import { useState } from "react";

import { diffLines, diffStats } from "@/lib/agent/diff";
import { toolEdits, type AgentItem } from "@/lib/agent/loop";
import { commandRule, describeCall } from "@/lib/agent/tools";
import type { Approval } from "@/lib/agent/sessions";
import { isComputerTool } from "@/lib/desktop/computer";
import { openPreview } from "@/lib/visuals/preview";
import { ChevronDownIcon, EditIcon, FileIcon, ImageIcon, SearchIcon, SparkleIcon, TerminalIcon } from "@/components/ui/icons";

import { Markdown } from "@/components/chat/markdown";

import { EditDiff } from "./diff-view";

type ToolItem = Extract<AgentItem, { kind: "tool" }>;

const ICON: Record<string, typeof FileIcon> = {
  read_file: FileIcon,
  list_dir: FileIcon,
  glob: SearchIcon,
  grep: SearchIcon,
  edit_file: EditIcon,
  write_file: EditIcon,
  apply_patch: EditIcon,
  run_command: TerminalIcon,
  task: SparkleIcon,
  run_terminal: TerminalIcon,
  read_computer_file: FileIcon,
  list_computer_dir: FileIcon,
  write_computer_file: EditIcon,
  multi_edit: EditIcon,
  move_file: EditIcon,
  delete_file: EditIcon,
  git_commit: TerminalIcon,
  git_branch: TerminalIcon,
  start_background: TerminalIcon,
  read_background: TerminalIcon,
  read_terminal: TerminalIcon,
  stop_background: TerminalIcon,
  web_search: SearchIcon,
  fetch_url: SearchIcon,
  ask_user: SparkleIcon,
};

/** What the approval row asks, per tool. */
function approvalQuestion(name: string, isCommand: boolean): string {
  if (isCommand || name === "start_background") return "Run this command?";
  if (name === "write_file") return "Write this file?";
  if (name === "delete_file") return "Delete this?";
  if (name === "move_file") return "Move this?";
  if (name === "git_commit") return "Make this commit?";
  if (name === "git_branch") return "Switch branch?";
  if (name === "generate_image") return "Make this picture with your provider? It costs a few cents.";
  if (name === "generate_video") return "Make this video with your provider? It costs cents per second and takes a minute or more.";
  if (name === "task") return "Let a subagent change files in its own worktree? Its work is committed on a branch of its own.";
  return "Make this edit?";
}

const STATUS: Partial<Record<ToolItem["status"], string>> = {
  waiting: "Waiting for you",
  running: "Running…",
  error: "Failed",
  denied: "Declined",
  stopped: "Stopped",
};

/** A subagent run in the background: the call itself is done at once, this says where the subagent is. */
const BACKGROUND_STATUS: Record<NonNullable<ToolItem["background"]>["status"], string> = {
  running: "Running in the background…",
  done: "Ended",
  error: "Failed",
  stopped: "Stopped",
};

/**
 * One tool call in the transcript: a one-line summary that opens to its output. Edits show their diff
 * (open by default), commands their output, subagents (`task`) their steps and report. A call waiting for
 * the user's OK shows the approval buttons.
 */
export function ToolCard({ item, onAnswer, onChoose }: { item: ToolItem; onAnswer?: (a: Approval) => void; onChoose?: (answer: string) => void }) {
  if (item.name === "ask_user" && item.status === "done") return <AskCard item={item} onChoose={onChoose} />;
  if (item.artifact) return <ArtifactCard artifact={item.artifact} />;
  // A run_script call waiting for the user: the approval is for one call inside it, shown with that call's own card.
  const inner = item.name === "run_script" && item.status === "waiting" ? item.sub?.find((s): s is ToolItem => s.kind === "tool" && s.status === "waiting") : undefined;
  if (inner)
    return (
      <div className="space-y-2">
        <ToolCardInner item={{ ...item, status: "running" }} />
        <ToolCardInner item={inner} onAnswer={onAnswer} />
      </div>
    );
  return <ToolCardInner item={item} onAnswer={onAnswer} />;
}

/** show_artifact (docs/product/desktop.md#artifacts): the file it shared, opened in the preview beside the session. */
function ArtifactCard({ artifact }: { artifact: NonNullable<ToolItem["artifact"]> }) {
  const open = () => openPreview({ lang: artifact.lang, code: artifact.content, title: artifact.title });
  return (
    <button type="button" onClick={open} className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-border px-4 py-2.5 text-left hover:bg-hover">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface text-muted">
        <ImageIcon size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{artifact.title}</span>
        <span className="block truncate font-mono text-xs text-muted">{artifact.path}</span>
      </span>
      <span className="shrink-0 text-sm text-muted">Open</span>
    </button>
  );
}

/** ask_user: the question, and its choices as buttons while it is the open question. */
function AskCard({ item, onChoose }: { item: ToolItem; onChoose?: (answer: string) => void }) {
  const choices = Array.isArray(item.args.choices) ? item.args.choices.map(String).filter(Boolean).slice(0, 6) : [];
  return (
    <div className="rounded-2xl border border-border p-4">
      <p className="text-[15px] leading-7">{String(item.args.question ?? "")}</p>
      {choices.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {choices.map((c) => (
            <button
              key={c}
              type="button"
              disabled={!onChoose}
              onClick={() => onChoose?.(c)}
              className="min-h-10 rounded-full border border-border px-4 text-left text-sm enabled:hover:bg-hover disabled:opacity-60"
            >
              {c}
            </button>
          ))}
        </div>
      )}
      {onChoose && <p className="mt-2 text-xs text-muted">{choices.length ? "Pick one, or reply below." : "Reply below."}</p>}
    </div>
  );
}

function ToolCardInner({ item, onAnswer }: { item: ToolItem; onAnswer?: (a: Approval) => void }) {
  const edits = toolEdits(item);
  const isEdit = edits.length > 0;
  const isCommand = item.name === "run_command" || item.name === "run_terminal";
  const [open, setOpen] = useState(isEdit || item.status === "waiting");
  const Icon = ICON[item.name] ?? FileIcon;
  const stats = edits.length
    ? edits.map((e) => diffStats(diffLines(e.before, e.after))).reduce((a, b) => ({ added: a.added + b.added, removed: a.removed + b.removed }))
    : null;
  const bg = item.background;
  const failed = item.status === "error" || bg?.status === "error" || (isCommand && item.status === "done" && item.exitCode !== undefined && item.exitCode !== 0);
  const rule = isCommand ? commandRule(String(item.args.command ?? "")) : null;
  const steps = item.sub?.filter((s): s is ToolItem => s.kind === "tool") ?? [];

  return (
    <div className={`overflow-hidden rounded-xl border ${item.status === "waiting" ? "border-accent" : "border-border"}`}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex min-h-10 w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-hover"
        aria-expanded={open}
      >
        <Icon size={15} />
        <span className={`min-w-0 flex-1 truncate ${isCommand ? "font-mono text-[13px]" : ""}`}>{describeCall(item.name, item.args)}</span>
        {stats && (
          <span className="shrink-0 font-mono text-xs">
            <span className="text-[#16a34a]">+{stats.added}</span> <span className="text-danger">-{stats.removed}</span>
          </span>
        )}
        {item.sub && steps.length > 0 && (
          <span className="shrink-0 text-xs text-muted">
            {steps.length} {steps.length === 1 ? "step" : "steps"}
          </span>
        )}
        {bg ? (
          <span className={`shrink-0 text-xs ${failed ? "text-danger" : "text-muted"}`}>{BACKGROUND_STATUS[bg.status]}</span>
        ) : (STATUS[item.status] || failed) && (
          <span className={`shrink-0 text-xs ${failed ? "text-danger" : "text-muted"}`}>
            {failed && item.status === "done"
              ? `Exit ${item.exitCode}`
              : item.status === "running" && isComputerTool(item.name)
                ? "Asking you in a dialog…"
                : STATUS[item.status]}
          </span>
        )}
        <ChevronDownIcon size={14} className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="border-t border-border bg-surface">
          {item.status === "waiting" && item.edit === undefined && item.name !== "run_command" && item.args.content !== undefined && (
            <EditDiff before="" after={String(item.args.content)} path={typeof item.args.path === "string" ? item.args.path : undefined} />
          )}
          {item.status === "waiting" && item.name === "edit_file" && (
            <EditDiff before={String(item.args.old_string ?? "")} after={String(item.args.new_string ?? "")} />
          )}
          {item.status === "waiting" && item.name === "apply_patch" && (
            <pre className="max-h-80 overflow-auto px-3 py-2 font-mono text-[12px] leading-5 whitespace-pre-wrap">{String(item.args.patch ?? "")}</pre>
          )}
          {item.status === "waiting" && item.name === "task" && (
            <p className="px-3 py-2 text-sm whitespace-pre-wrap">{String(item.args.prompt ?? "")}</p>
          )}
          {item.status !== "waiting" && item.name === "run_script" && (
            <pre className="max-h-60 overflow-auto border-b border-border px-3 py-2 font-mono text-[12px] leading-5 whitespace-pre-wrap">{String(item.args.script ?? "")}</pre>
          )}
          {item.sub && <SubagentSteps steps={steps} />}
          {item.image && (
            // eslint-disable-next-line @next/next/no-img-element -- a data URL from the desktop app
            <img src={item.image} alt="Screenshot" className="max-h-80 w-full object-contain" />
          )}
          {edits.length > 1 ? (
            edits.map((e) => (
              <div key={e.path} className="border-b border-border last:border-b-0">
                <p className="px-3 pt-2 font-mono text-xs text-muted">{e.path}</p>
                <EditDiff before={e.before} after={e.after} path={e.path} />
              </div>
            ))
          ) : edits.length ? (
            <EditDiff before={edits[0].before} after={edits[0].after} path={edits[0].path} />
          ) : item.sub && item.name !== "run_script" && (bg ? bg.report : item.output) && item.status === "done" ? (
            <div className="max-h-96 overflow-auto px-3 py-2 text-sm">
              <Markdown text={(bg ? bg.report : item.output) ?? ""} />
            </div>
          ) : item.output && item.status !== "waiting" ? (
            <pre className="max-h-80 overflow-auto px-3 py-2 font-mono text-[12px] leading-5 whitespace-pre-wrap text-muted">{item.output}</pre>
          ) : null}
        </div>
      )}
      {item.status === "waiting" && item.notice && (
        // What a plugin's permission hook said about this call (docs/product/desktop.md#plugins).
        <p className="border-t border-border px-3 py-2 text-sm whitespace-pre-wrap text-muted">{item.notice}</p>
      )}
      {item.status === "waiting" && onAnswer && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2.5">
          <span className="mr-auto text-sm">{approvalQuestion(item.name, isCommand)}</span>
          <button type="button" onClick={() => onAnswer("deny")} className="min-h-9 rounded-full px-3 text-sm text-muted hover:bg-hover hover:text-foreground">
            Decline
          </button>
          {((!isCommand && item.kind === "tool" && ["edit_file", "write_file", "multi_edit", "move_file"].includes(item.name)) || rule) && (
            <button
              type="button"
              onClick={() => onAnswer("always")}
              className="min-h-9 rounded-full border border-border px-3 text-sm hover:bg-hover"
              title={isCommand ? `Don't ask again for “${rule}” in this project` : "Switch this session to Auto-edit"}
            >
              {isCommand ? `Always allow “${rule}”` : "Allow all edits"}
            </button>
          )}
          <button type="button" onClick={() => onAnswer("once")} className="min-h-9 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground">
            {isCommand || item.name === "start_background" ? "Run" : "Allow"}
          </button>
        </div>
      )}
    </div>
  );
}

/** A subagent's tool calls, one line each, above its report. */
function SubagentSteps({ steps }: { steps: ToolItem[] }) {
  if (!steps.length) return <p className="px-3 py-2 text-xs text-muted">Starting…</p>;
  return (
    <ul className="max-h-56 overflow-auto border-b border-border px-3 py-2">
      {steps.map((s) => {
        const Icon = ICON[s.name] ?? FileIcon;
        return (
          <li key={s.id} className="flex min-w-0 items-center gap-2 py-0.5 text-xs text-muted">
            <Icon size={12} />
            <span className="min-w-0 flex-1 truncate">{describeCall(s.name, s.args)}</span>
            {s.status !== "done" && <span className={`shrink-0 ${s.status === "error" ? "text-danger" : ""}`}>{STATUS[s.status]}</span>}
          </li>
        );
      })}
    </ul>
  );
}
