"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Group, Tabs } from "@/components/chat/settings-controls";
import { CopyButton } from "@/components/ui/copy-button";

const INSTALL = "npm install -g @neuralgtr/ngtr";
/** What each editor's own settings file wants for an agent of the Agent Client Protocol. Names and formats are theirs. */
const EDITORS = {
  zed: { name: "Zed", file: "settings.json", config: { agent_servers: { NeuralGTR: { type: "custom", command: "ngtr", args: ["acp"], env: {} } } } },
  jetbrains: { name: "JetBrains", file: "~/.jetbrains/acp.json", config: { agent_servers: { NeuralGTR: { command: "ngtr", args: ["acp"] } } } },
} as const;
type Editor = keyof typeof EDITORS;

/** Settings → Code: NeuralGTR Code inside another editor (docs/product/code.md#in-your-editor-ngtr-acp), with what to copy. */
export function EditorSetup() {
  const t = useTranslations("code.editorSetup");
  const [editor, setEditor] = useState<Editor>("zed");
  const { name, file, config } = EDITORS[editor];
  const text = JSON.stringify(config, null, 2);
  const steps = editor === "zed" ? t("zedStep") : t("jetbrainsStep", { file });
  return (
    <Group title={t("title")} hint={t("intro")}>
      <div className="flex flex-col gap-4 py-4">
      <Tabs tabs={(Object.keys(EDITORS) as Editor[]).map((id) => ({ id, label: EDITORS[id].name }))} value={editor} onChange={setEditor} label={t("editor")} />
      <ol className="flex flex-col gap-4 text-sm">
        <li className="flex flex-col gap-2">
          <span>{t("installStep")}</span>
          <div className="flex items-center gap-2 rounded-xl border border-border bg-surface py-1 pr-1 pl-3">
            <code className="min-w-0 flex-1 overflow-x-auto text-xs whitespace-nowrap">{INSTALL}</code>
            <CopyButton text={INSTALL} label={t("copyCommand")} className="size-9 shrink-0 justify-center rounded-lg text-muted hover:text-foreground" />
          </div>
        </li>
        <li className="flex flex-col gap-2">
          <span>{steps}</span>
          <div className="relative rounded-xl border border-border bg-surface">
            <pre className="overflow-x-auto p-3 pr-12 text-xs leading-5">{text}</pre>
            <CopyButton text={text} label={t("copyConfig")} className="absolute top-1 right-1 size-9 justify-center rounded-lg bg-surface text-muted hover:text-foreground" />
          </div>
        </li>
        <li>{t("startStep", { name })}</li>
      </ol>
      <p className="text-xs leading-5 text-muted">{t("pathHint")}</p>
      </div>
    </Group>
  );
}
