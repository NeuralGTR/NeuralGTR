"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { desktopCall } from "@/lib/desktop/desktop-bridge";

import { Row, secondaryBtn } from "./settings-controls";

/** What the desktop main process keeps (desktop/src/code/remembered.ts). */
interface Remembered {
  folders: string[];
  tools: string[];
  commands: { command: string; cwd: string; keys: boolean }[];
  files: string[];
}

/**
 * Settings → Chat → Allowed without asking (docs/product/desktop.md#remembered-approvals): the questions the user ticked
 * "Don't ask again" or "Always" for, each removable. The list lives in the desktop main process, which is what decides; this
 * page only shows it.
 */
export function RememberedSettings() {
  const t = useTranslations("settings.remembered");
  const [list, setList] = useState<Remembered | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void desktopCall<Remembered>("approvals:list").then(setList, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  const forget = (kind: keyof Remembered, value: string | { command: string; cwd: string }) =>
    void desktopCall<Remembered>("approvals:forget", { kind, value }).then(setList, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));

  const items = list
    ? [
        ...list.commands.map((c) => ({
          kind: "commands" as const,
          key: `command:${c.cwd}\n${c.command}`,
          value: { command: c.command, cwd: c.cwd },
          label: t("command", { command: c.command, folder: c.cwd, keys: c.keys ? "yes" : "no" }),
        })),
        ...list.files.map((f) => ({ kind: "files" as const, key: `file:${f}`, value: f, label: t("file", { file: f }) })),
        ...list.folders.map((f) => ({ kind: "folders" as const, key: `folder:${f}`, value: f, label: t("folder", { folder: f }) })),
        ...list.tools.map((x) => {
          const at = x.indexOf(":");
          const kind = x.slice(0, at);
          const name = x.slice(at + 1);
          if (kind === "extra") return { kind: "tools" as const, key: x, value: x, label: t("tool", { tool: name }) };
          const [, server = "?", tool = name] = name.split("__");
          return { kind: "tools" as const, key: x, value: x, label: t("mcpTool", { tool, server }) };
        }),
      ]
    : [];
  return (
    <Row title={t("title")} hint={t("hint")} stack>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {list && !items.length && <p className="text-sm text-muted">{t("none")}</p>}
      {items.map((i) => (
        <div key={i.key} className="flex items-center justify-between gap-3">
          <span className="min-w-0 truncate text-sm" title={i.label}>
            {i.label}
          </span>
          <button type="button" onClick={() => forget(i.kind, i.value)} className={`${secondaryBtn} shrink-0`}>
            {t("remove")}
          </button>
        </div>
      ))}
    </Row>
  );
}
