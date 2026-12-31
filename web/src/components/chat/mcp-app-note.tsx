"use client";

import { useTranslations } from "next-intl";

/** In place of an MCP server's own page (docs/product/code.md#mcp-apps), which only the desktop app shows: whose it is, and where to open it. */
export function McpAppNote({ server }: { server: string }) {
  const t = useTranslations("chat.mcpApp");
  const title = t("from", { server });
  return (
    <div role="group" aria-label={title} className="overflow-hidden rounded-xl border border-border bg-background">
      <p className="border-b border-border bg-surface px-3 py-2.5 text-sm font-medium [overflow-wrap:anywhere]">{title}</p>
      <p className="px-3 py-3 text-sm text-muted">{t("onlyDesktop")}</p>
    </div>
  );
}
