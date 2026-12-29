"use client";

import { useTranslations } from "next-intl";

import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { panelCall, panelStart, type PanelRef } from "@/lib/desktop/plugin-panels";

import { AppFrame } from "./app-frame";

/**
 * A plugin's own panel (docs/product/code.md#panels), in the frame MCP apps run in (app-frame.tsx): no network at all,
 * nothing of the app within reach but one saved value (plugin-panels.ts) and, where `say` is given, a message the user
 * reads and allows first. The main process gives its page only while the plugin is on and unchanged.
 */
export function PluginPanel({ at, title, plugin, say }: { at: PanelRef; title: string; plugin: string; say?: (text: string) => void }) {
  const t = useTranslations("chat.mcpApp");
  return (
    <AppFrame
      title={t("panelFrom", { title, plugin })}
      by={plugin}
      maker={t("notOursPlugin")}
      again={t("tryAgain")}
      pageKey={`${at.project?.id ?? ""}/${at.plugin}/${at.panel}`}
      load={async () => ({
        ...(await desktopCall<{ html: string }>("code:plugin-page", { project: at.project?.id, id: at.plugin, panel: at.panel })),
        domains: { connect: [], resource: [] },
        tool: { name: at.panel, inputSchema: { type: "object" } },
      })}
      args={at.project ? { project: at.project.name } : {}}
      app={panelStart(at)}
      call={(tool, args) => panelCall(at, tool, args)}
      read={() => Promise.reject(new Error("A panel has no resources."))}
      say={say}
    />
  );
}
