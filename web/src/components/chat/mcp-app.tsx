"use client";

import { useTranslations } from "next-intl";

import { desktopCall } from "@/lib/desktop/desktop-bridge";
import type { McpAppRef } from "@/lib/tools/mcp-apps";

import { AppFrame, type AppFrameProps } from "./app-frame";

/** Where the app's call was made, and what it may reach there. */
export interface McpAppPlace {
  /** The Code project's id, or `@chats` in a chat. */
  project: string;
  /** Runs a tool of the app's server, after the normal approval. */
  call: (tool: string, args: Record<string, unknown>) => Promise<unknown>;
  /** Sends a message as the user's, once they said yes; without it the app can't ask. */
  say?: (text: string) => void;
}

/**
 * An MCP server's own page for a tool's result (docs/product/code.md#mcp-apps), in the sandboxed frame that names the server
 * (app-frame.tsx). Its tool calls are approved like the model's.
 */
export function McpApp({ name, args, app, place }: { name: string; args: Record<string, unknown>; app: McpAppRef; place: McpAppPlace }) {
  const t = useTranslations("chat.mcpApp");
  const from = { project: place.project, name };
  return (
    <AppFrame
      title={t("from", { server: app.server })}
      by={app.server}
      maker={t("notOurs")}
      again={t("retry")}
      pageKey={name}
      load={(retry) => desktopCall<Awaited<ReturnType<AppFrameProps["load"]>>>("code:mcp-app", { ...from, start: retry })}
      args={args}
      app={app}
      call={place.call}
      read={(uri) => desktopCall("code:mcp-app", { ...from, read: uri })}
      say={place.say}
    />
  );
}
