"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";

import { ChatBubbleIcon, TerminalIcon } from "@/components/ui/icons";
import { toolActivity } from "@/lib/agent/activity";
import type { AgentItem } from "@/lib/agent/loop";
import type { CodeSession } from "@/lib/agent/sessions";
import { subagentNodes } from "@/lib/agent/subagent-view";
import { codeCall, desktopBridge, useRemoteCode } from "@/lib/desktop/desktop-bridge";

import { Section } from "./section";
import { SubagentTree } from "./subagent-tree";

type ToolItem = Extract<AgentItem, { kind: "tool" }>;

/** How often the background commands are read again while the overview is open. */
const EVERY_MS = 3000;

const working = (it: AgentItem): it is ToolItem => it.kind === "tool" && it.name !== "task" && it.status === "running";

/**
 * What a session has going at this moment (docs/product/code.md#inspector): the subagents of its last message as a live
 * tree (subagent-tree.tsx), the calls being run, commands left in the background, and helper sessions. Nothing there:
 * nothing shown.
 */
export function RunningNow(props: { session: CodeSession; projectId: string; running: boolean; helpers: { id: string; title: string; doing: string }[]; onOpenSession: (id: string) => void }) {
  const t = useTranslations("code.inspector");
  const { session, projectId } = props;
  const remote = useRemoteCode();
  // Commands on this computer only: a paired browser and a cloud session can't be asked for them.
  const here = !remote && !session.cloud && !!desktopBridge();
  const [commands, setCommands] = useState<{ project: string; list: { id: string; command: string }[] }>({ project: projectId, list: [] });
  useEffect(() => {
    if (!here) return;
    let live = true;
    const read = () =>
      codeCall<{ id: string; command: string }[]>("code:background-list", { project: projectId }).then(
        (list) => live && setCommands({ project: projectId, list }),
        () => undefined,
      );
    void read();
    const timer = setInterval(() => void read(), EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [here, projectId]);
  const background = here && commands.project === projectId ? commands.list : [];
  const calls = props.running ? session.items.filter(working) : [];
  const now = calls.length + background.length + props.helpers.length > 0;

  return (
    <>
    {subagentNodes(session.items).length > 0 && (
      <Section title={t("subagents")}>
        <SubagentTree session={session} />
      </Section>
    )}
    {now && <Section title={t("runningNow")}>
      <ul className="flex flex-col gap-2.5" aria-live="off">
        {calls.map((it) => (
          <Line key={it.id} icon={<TerminalIcon size={14} />} title={toolActivity(it.name, it.args)} />
        ))}
        {background.map((c) => (
          <Line key={c.id} icon={<TerminalIcon size={14} />} title={c.command} mono note={t("backgroundCommand")} />
        ))}
        {props.helpers.map((h) => (
          <Line key={h.id} icon={<ChatBubbleIcon size={14} />} title={h.title} doing={h.doing} note={t("helperSession")} onOpen={() => props.onOpenSession(h.id)} />
        ))}
      </ul>
    </Section>}
    </>
  );
}

function Line({ icon, title, doing, note, mono, onOpen }: { icon: ReactNode; title: string; doing?: string; note?: string; mono?: boolean; onOpen?: () => void }) {
  const text = (
    <>
      <span className={`block truncate text-sm ${mono ? "font-mono text-[13px]" : ""}`} title={title}>
        {title}
      </span>
      {doing && <span className="shimmer-text block truncate text-xs">{doing}</span>}
      {note && <span className="block truncate text-xs text-muted">{note}</span>}
    </>
  );
  return (
    <li className="flex items-start gap-2.5">
      <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-accent-ink">{icon}</span>
      {onOpen ? (
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left hover:underline">
          {text}
        </button>
      ) : (
        <div className="min-w-0 flex-1">{text}</div>
      )}
    </li>
  );
}
