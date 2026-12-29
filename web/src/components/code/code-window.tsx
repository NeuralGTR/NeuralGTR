"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";

import { McpFormDialog } from "@/components/chat/mcp-form-dialog";
import { ScreenSetupDialog } from "@/components/chat/screen-setup-dialog";
import { ArrowLeftIcon, SidebarIcon } from "@/components/ui/icons";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useMenuShortcuts, useShortcutKeys } from "@/hooks/use-shortcuts";
import { useTheme } from "@/hooks/use-theme";
import { loadMemories, loadProjects, loadSettings } from "@/lib/chat/conversation-store";
import { projectForCode, workspaceContext } from "@/lib/chat/projects";
import { askMainWindow, windowStart } from "@/lib/desktop/app-windows";
import { useDesktopCommands } from "@/lib/desktop/desktop-app";
import { onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { rereadDeviceKeys } from "@/lib/desktop/device-keys";
import { uuid } from "@/lib/secure-context";

import { CODE_NEW_EVENT, CODE_SEARCH_EVENT } from "./code-events";
import { CodeWorkspace, type CodeOpen } from "./code-workspace";
import { ElsewhereFrame } from "./elsewhere";

const read = () => ({ settings: loadSettings(), projects: loadProjects(), memories: loadMemories() });

/**
 * A window of the desktop app with Code sessions only (docs/product/desktop.md#windows). It reads the settings, projects
 * and memories the main window keeps and never writes them, and holds no chats, so two windows can't save over each
 * other. What it doesn't have (Settings, chats) opens in the main window.
 */
export function CodeWindow() {
  const t = useTranslations("chat.chatApp");
  const tc = useTranslations("code.sessionTabs");
  const [navSlot, setNavSlot] = useState<HTMLElement | null>(null);
  const wide = useMediaQuery("(min-width: 768px)");
  const [sidebar, setSidebar] = useState(false);
  const [open, setOpen] = useState<CodeOpen | null>(null);
  const [saved, setSaved] = useState(read);
  useTheme();
  useMenuShortcuts();
  useEffect(() => {
    // Changed in the main window: its saves arrive as storage events; its keys are in the main process.
    const changed = () => setSaved(read());
    const front = () => void rereadDeviceKeys();
    window.addEventListener("storage", changed);
    window.addEventListener("focus", front);
    return () => {
      window.removeEventListener("storage", changed);
      window.removeEventListener("focus", front);
    };
  }, []);
  useEffect(() => {
    document.title = "Code · NeuralGTR";
    const show = (id: unknown) => typeof id === "string" && setOpen({ key: uuid(), sessionId: id });
    const off = onDesktopEvent("windows:open-session", show);
    void windowStart().then((s) => {
      s?.commands.forEach((c) => window.dispatchEvent(new Event(`neuralgtr:${c}`)));
      s?.sessions.forEach(show);
      // An empty window starts with the list to pick from.
      if (s && !s.tabs?.length) setSidebar(true);
    });
    return off;
  }, []);

  const commands = useMemo(
    () => ({
      "new-chat": () => void window.dispatchEvent(new Event(CODE_NEW_EVENT)),
      search: () => void window.dispatchEvent(new Event(CODE_SEARCH_EVENT)),
      "toggle-sidebar": () => setSidebar((v) => !v),
    }),
    [],
  );
  useDesktopCommands(commands);
  useShortcutKeys({
    newChat: commands["new-chat"],
    searchChats: commands.search,
    sidebar: commands["toggle-sidebar"],
    shortcuts: () => askMainWindow("shortcuts"),
    privateChat: () => askMainWindow("private-chat"),
  });

  const { settings, projects, memories } = saved;
  return (
    <div className="relative flex h-dvh overflow-hidden bg-background text-foreground">
      <div
        className={`fixed inset-y-0 left-0 z-40 w-[280px] max-w-[85vw] bg-sidebar transition-transform duration-200 md:static md:z-auto md:transition-[margin] md:translate-x-0 md:shadow-none ${
          sidebar ? "translate-x-0 shadow-pop md:ml-0" : "-translate-x-full md:-ml-[280px]"
        }`}
        inert={!sidebar}
      >
        <aside className="flex h-full w-full flex-col border-r border-border bg-sidebar">
          <div data-titlebar="sidebar" className="flex h-16 shrink-0 items-center justify-end pr-3 pl-5">
            <button
              type="button"
              onClick={() => setSidebar(false)}
              aria-label={t("closeSidebar")}
              title={t("closeSidebar")}
              className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
            >
              <SidebarIcon />
            </button>
          </div>
          <div className="px-3">
            <button type="button" onClick={() => askMainWindow()} className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-sm text-muted hover:bg-hover hover:text-foreground">
              <ArrowLeftIcon size={17} />
              {tc("mainWindow")}
            </button>
          </div>
          <div ref={setNavSlot} className="min-h-0 flex-1 overflow-y-auto" />
        </aside>
      </div>
      {sidebar && !wide && <button type="button" aria-label={t("closeSidebar")} className="fixed inset-0 z-30 bg-[var(--overlay)]" onClick={() => setSidebar(false)} />}
      <div className="relative flex min-w-0 flex-1" inert={sidebar && !wide}>
        <ElsewhereFrame>
          <CodeWorkspace
            open={open}
            shell={{
              navSlot,
              sidebarOpen: sidebar,
              openSidebar: () => setSidebar(true),
              closeOnPhone: () => setSidebar(false),
              modEnter: settings.sendKey === "mod-enter",
              onConnect: () => askMainWindow("local-models"),
              onBrowserSettings: () => askMainWindow("browser-settings"),
              customModels: settings.customModels,
              modelOptions: settings.modelOptions,
              workspace: (computer, codeProject) => {
                const p = projectForCode(projects, computer, codeProject);
                return p ? workspaceContext(p, memories) : undefined;
              },
            }}
          />
        </ElsewhereFrame>
      </div>
      <McpFormDialog />
      <ScreenSetupDialog />
    </div>
  );
}
