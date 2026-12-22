"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { launchCommandOf, TOOLS } from "@/lib/models/launch-tools";

import { Group, secondaryBtn } from "./settings-controls";

/** Names and commands, not words: the same in every language. */
const INSTALL = "npm install -g @neuralgtr/ngtr";
const PICKER = "ngtr launch";

/** `env` runs a command of the user's own: it has no name to look for here (`ngtr launch --list` shows it). */
const LISTED = TOOLS.filter((t) => t.id !== "env");
/** How many show before **Show all**. */
const FIRST = 6;

/** A command to run in a terminal, with a button that copies it. */
function Command({ text }: { text: string }) {
  const t = useTranslations("localModels.launchTools");
  return (
    <div className="flex min-w-0 items-center gap-1 rounded-lg border border-border bg-hover/40 pl-3">
      <code className="min-w-0 flex-1 py-1.5 font-mono text-[13px] break-words whitespace-pre-wrap">{text}</code>
      <CopyButton text={text} label={t("copy", { command: text })} className="size-10 shrink-0 justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-foreground sm:size-9" />
    </div>
  );
}

/**
 * Settings → Models → On this computer, in NeuralGTR Desktop: the coding tools `ngtr launch` starts on this computer's
 * local models, each with its command to copy (docs/product/local-models.md#starting-a-coding-tool-on-your-local-models).
 * `on`: the local API is running; while it isn't, the card says that comes first.
 */
export function LaunchToolsCard({ on }: { on: boolean }) {
  const t = useTranslations("localModels.launchTools");
  const [all, setAll] = useState(false);
  return (
    <Group title={t("title")} hint={t("hint")}>
      {!on && (
        <p role="status" className="border-b border-border py-3 text-[13px] leading-5 text-muted">
          {t("turnOnFirst")}
        </p>
      )}
      <div className="flex flex-col gap-4 border-b border-border py-4">
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-[13px] leading-5">{t("getNgtr")}</p>
          <Command text={INSTALL} />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-[13px] leading-5">{t("pickInTerminal")}</p>
          <Command text={PICKER} />
        </div>
      </div>
      <ul aria-label={t("title")} className="grid gap-x-6 sm:grid-cols-2">
        {(all ? LISTED : LISTED.slice(0, FIRST)).map((tool) => (
          <li key={tool.id} className="flex min-w-0 flex-col gap-2 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">{tool.name}</p>
              <p className="text-[13px] leading-5 text-muted">{t("about", { tool: tool.id })}</p>
            </div>
            <div className="mt-auto">
              <Command text={launchCommandOf(tool, t("task"))} />
            </div>
          </li>
        ))}
      </ul>
      <div className="pt-1 pb-4">
        <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className={secondaryBtn}>
          {all ? t("showLess") : t("showAll", { count: LISTED.length })}
        </button>
      </div>
    </Group>
  );
}
