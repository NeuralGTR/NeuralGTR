"use client";

import { useState } from "react";

import { diffLines, diffStats } from "@/lib/agent/diff";
import type { AgentItem } from "@/lib/agent/loop";
import { commandRule, describeCall } from "@/lib/agent/tools";
import type { Approval } from "@/lib/agent/sessions";
import { isComputerTool } from "@/lib/desktop/computer";
import { ChevronDownIcon, EditIcon, FileIcon, SearchIcon, SparkleIcon, TerminalIcon } from "@/components/ui/icons";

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
  run_command: TerminalIcon,
  task: SparkleIcon,
  run_terminal: TerminalIcon,
  read_computer_file: FileIcon,
  list_computer_dir: FileIcon,
  write_computer_file: EditIcon,
};

const STATUS: Partial<Record<ToolItem["status"], string>> = {
  waiting: "Waiting for you",
  running: "Running…",
  error: "Failed",
  denied: "Declined",
  stopped: "Stopped",
};

/**
 * One tool call in the transcript: a one-line summary that opens to its output. Edits show their diff
 * (open by default), commands their output, subagents (`task`) their steps and report. A call waiting for
 * the user's OK shows the approval buttons.
 */
export function ToolCard({ item, onAnswer }: { item: ToolItem; onAnswer?: (a: Approval) => void }) {
  const isEdit = !!item.edit;
  const isCommand = item.name === "run_command" || item.name === "run_terminal";
  const [open, setOpen] = useState(isEdit || item.status === "waiting");
  const Icon = ICON[item.name] ?? FileIcon;
  const stats = item.edit ? diffStats(diffLines(item.edit.before, item.edit.after)) : null;
  const failed = item.status === "error" || (isCommand && item.status === "done" && item.exitCode !== undefined && item.exitCode !== 0);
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
        {(STATUS[item.status] || failed) && (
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
            <EditDiff before="" after={String(item.args.content)} />
          )}
          {item.status === "waiting" && item.name === "edit_file" && (
            <EditDiff before={String(item.args.old_string ?? "")} after={String(item.args.new_string ?? "")} />
          )}
          {item.sub && <SubagentSteps steps={steps} />}
          {item.edit ? (
            <EditDiff before={item.edit.before} after={item.edit.after} />
          ) : item.sub && item.output && item.status === "done" ? (
            <div className="max-h-96 overflow-auto px-3 py-2 text-sm">
              <Markdown text={item.output} />
            </div>
          ) : item.output && item.status !== "waiting" ? (
            <pre className="max-h-80 overflow-auto px-3 py-2 font-mono text-[12px] leading-5 whitespace-pre-wrap text-muted">{item.output}</pre>
          ) : null}
        </div>
      )}
      {item.status === "waiting" && onAnswer && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2.5">
          <span className="mr-auto text-sm">{isCommand ? "Run this command?" : item.name === "write_file" ? "Write this file?" : "Make this edit?"}</span>
          <button type="button" onClick={() => onAnswer("deny")} className="min-h-9 rounded-full px-3 text-sm text-muted hover:bg-hover hover:text-foreground">
            Decline
          </button>
          {(!isCommand || rule) && (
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
            {isCommand ? "Run" : "Allow"}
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
