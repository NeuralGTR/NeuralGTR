/**
 * What the user ticked "Don't ask again" or "Always" for (docs/product/code.md#remembered-approvals), in words. The desktop
 * main process keeps the list (desktop/src/code/remembered.ts) and decides by it; Settings here and in the native app show it.
 */

import { translator } from "@/lib/i18n/core";

export interface Remembered {
  folders: string[];
  tools: string[];
  commands: { command: string; cwd: string; keys: boolean }[];
  files: string[];
}

/** One of them: `kind` and `value` are what `approvals:forget` takes. */
export interface RememberedItem {
  kind: keyof Remembered;
  value: string | { command: string; cwd: string };
  key: string;
  label: string;
}

export function rememberedItems(list: Remembered): RememberedItem[] {
  const t = translator("settings");
  return [
    ...list.commands.map((c) => ({
      kind: "commands" as const,
      key: `command:${c.cwd}\n${c.command}`,
      value: { command: c.command, cwd: c.cwd },
      label: t("remembered.command", { command: c.command, folder: c.cwd, keys: c.keys ? "yes" : "no" }),
    })),
    ...list.files.map((f) => ({ kind: "files" as const, key: `file:${f}`, value: f, label: t("remembered.file", { file: f }) })),
    ...list.folders.map((f) => ({ kind: "folders" as const, key: `folder:${f}`, value: f, label: t("remembered.folder", { folder: f }) })),
    ...list.tools.map((x) => {
      const at = x.indexOf(":");
      const name = x.slice(at + 1);
      if (x.slice(0, at) === "extra") return { kind: "tools" as const, key: x, value: x, label: t("remembered.tool", { tool: name }) };
      const [, server = "?", tool = name] = name.split("__");
      return { kind: "tools" as const, key: x, value: x, label: t("remembered.mcpTool", { tool, server }) };
    }),
  ];
}
