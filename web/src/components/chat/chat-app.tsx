"use client";

import { useCallback, useEffect, useState } from "react";

import {
  BulbIcon,
  CanvasIcon,
  EditIcon,
  FolderIcon,
  IncognitoIcon,
  ShuffleIcon,
  SidebarIcon,
  SparkleIcon,
  TerminalIcon,
} from "@/components/ui/icons";
import { AccountMenu, SignupNudge } from "@/components/account/account-menu";
import { NUDGE_KEY, nudgeAfterSend } from "@/lib/accounts/client";
import { canvasTitle, takeCanvasRequest, useCanvasRequest, withVersion } from "@/lib/canvas";
import { conversationToMarkdown, downloadFile, fileSlug } from "@/lib/chat-export";
import { closePreview, usePreview } from "@/lib/preview";
import { useAccount } from "@/hooks/use-account";
import { useChat } from "@/hooks/use-chat";
import { useIsClient } from "@/hooks/use-is-client";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useTheme } from "@/hooks/use-theme";
import { useVoiceMode } from "@/hooks/use-voice-mode";
import type { Project } from "@/types/chat";

import { CanvasPanel } from "./canvas-panel";
import { Composer } from "./composer";
import { MessageList } from "./message-list";
import { ModelPicker } from "./model-picker";
import { PreviewPanel } from "./preview-panel";
import { ProjectDialog } from "./project-dialog";
import { SearchDialog } from "./search-dialog";
import { SettingsPage } from "./settings-page";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { Sidebar } from "./sidebar";
import { VoiceMode } from "./voice-mode";

const SIDEBAR_KEY = "neuralgtr.sidebar";

const SUGGESTIONS = [
  { label: "Explain", icon: BulbIcon, text: "Explain how a transformer language model works" },
  { label: "Code", icon: TerminalIcon, text: "Write a Python function that parses a CSV file" },
  { label: "Ideas", icon: SparkleIcon, text: "Give me three ideas for a weekend project" },
  { label: "Surprise me", icon: ShuffleIcon, text: "Tell me something most people get wrong" },
];

function greeting(): string {
  const h = new Date().getHours();
  return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export function ChatApp() {
  // Chat state lives in localStorage, so render only in the browser.
  const isClient = useIsClient();
  return isClient ? <ChatView /> : <div className="h-dvh bg-background" />;
}

function loadSidebarOpen(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) !== "closed";
  } catch {
    return true;
  }
}

const iconBtn =
  "flex h-9 w-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground";

function ChatView() {
  const chat = useChat();
  const account = useAccount();
  // Guests are offered (never required) an account every few messages (docs/accounts.md#guests).
  const [nudge, setNudge] = useState(false);
  const promptEvery = account.info && !account.info.user ? account.info.signupPromptEvery : 0;
  const { send: chatSend } = chat;
  const send = useCallback(
    (...args: Parameters<typeof chatSend>) => {
      if (promptEvery > 0) {
        try {
          const r = nudgeAfterSend(Number(window.localStorage.getItem(NUDGE_KEY)) || 0, promptEvery);
          window.localStorage.setItem(NUDGE_KEY, String(r.sinceLast));
          if (r.show) setNudge(true);
        } catch {
          // Storage blocked: no prompt, chatting works as always.
        }
      }
      return chatSend(...args);
    },
    [chatSend, promptEvery],
  );
  const dismissNudge = useCallback(() => {
    setNudge(false);
    try {
      window.localStorage.setItem(NUDGE_KEY, "0");
    } catch {}
  }, []);
  const { theme, setTheme } = useTheme();
  // Desktop: a persistent, collapsible column. Mobile: an overlay drawer, closed by default.
  const [desktopOpen, setDesktopOpen] = useState(loadSidebarOpen);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState<Project | "new" | null>(null);
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const prefersDark = useMediaQuery("(prefers-color-scheme: dark)");
  const sidebarVisible = isDesktop ? desktopOpen : mobileOpen;

  const toggleDesktop = useCallback((open: boolean) => {
    setDesktopOpen(open);
    try {
      window.localStorage.setItem(SIDEBAR_KEY, open ? "open" : "closed");
    } catch {
      // Storage blocked: the choice lasts for this visit only.
    }
  }, []);

  const { newChat } = chat;
  const startNew = useCallback(() => {
    newChat();
    setMobileOpen(false);
  }, [newChat]);

  const { stop, isStreaming, isPrivate, setPrivate } = chat;
  const togglePrivate = useCallback(() => {
    setPrivate(!isPrivate);
    setMobileOpen(false);
  }, [setPrivate, isPrivate]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "Escape" && mobileOpen) {
        setMobileOpen(false);
      } else if (e.key === "Escape" && isStreaming && !e.defaultPrevented && !document.querySelector("dialog[open]")) {
        // Esc stops the reply, unless it is closing a dialog, menu or edit box first.
        stop();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        startNew();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        togglePrivate();
      } else if (mod && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setMobileOpen(false);
        setSettingsOpen(false);
        setShortcutsOpen(false);
        setSearchOpen((v) => !v);
      } else if (mod && (e.key === "/" || e.key === "?")) {
        e.preventDefault();
        setSearchOpen(false);
        setSettingsOpen(false);
        setShortcutsOpen((v) => !v);
      } else if (mod && !e.shiftKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        if (isDesktop) toggleDesktop(!desktopOpen);
        else setMobileOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [startNew, togglePrivate, toggleDesktop, desktopOpen, isDesktop, mobileOpen, stop, isStreaming]);

  // "Open in canvas" from a code block or reply: the canvas takes the new content and
  // keeps what it had as a version (Undo brings it back).
  const canvasRequest = useCanvasRequest();
  const { setCanvas } = chat;
  useEffect(() => {
    const r = canvasRequest && takeCanvasRequest();
    if (!r) return;
    closePreview();
    setCanvas((c) =>
      c ? { ...withVersion(c, r.content), title: r.title, language: r.language, open: true } : { ...r, versions: [], open: true },
    );
  }, [canvasRequest, setCanvas]);
  const preview = usePreview();
  const toggleCanvas = () => {
    closePreview();
    setCanvas((c) => (c ? { ...c, open: !c.open || !!preview } : { title: "Untitled", language: "markdown", content: "", versions: [], open: true }));
  };

  const voice = useVoiceMode(send, chat.settings.naturalVoice);
  const online = !chat.serverError;
  const activeProject = chat.projects.find((p) => p.id === chat.active?.projectId);
  const messages = chat.active?.messages ?? [];
  const isEmpty = messages.length === 0;
  const composer = (
    <Composer
      disabled={!!chat.serverError && chat.models.length === 0}
      isStreaming={chat.isStreaming}
      contextLength={chat.models.find((m) => m.id === chat.settings.model)?.context_length}
      vision={chat.models.find((m) => m.id === chat.settings.model)?.vision}
      onSend={send}
      onStop={chat.stop}
      onVoiceMode={() => void voice.start()}
      focusKey={chat.activeId ?? undefined}
      webSearch={{
        on: chat.settings.webSearch,
        toggle: () => chat.setSettings((s) => ({ ...s, webSearch: !s.webSearch })),
      }}
      research={{
        on: chat.settings.research,
        toggle: () => chat.setSettings((s) => ({ ...s, research: !s.research })),
      }}
      think={{ on: chat.settings.think, toggle: () => chat.setSettings((s) => ({ ...s, think: !s.think })) }}
    />
  );

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      {/* Sidebar: a light grey column with a hairline edge; the chat fills the rest. */}
      <div
        className={`fixed inset-y-0 left-0 z-40 w-[280px] transition-transform duration-200 md:static md:z-auto md:transition-[margin] ${
          mobileOpen ? "translate-x-0 shadow-pop" : "-translate-x-full"
        } md:translate-x-0 md:shadow-none ${desktopOpen ? "md:ml-0" : "md:-ml-[280px]"}`}
        inert={!sidebarVisible}
      >
        <Sidebar
          conversations={chat.conversations}
          projects={chat.projects}
          onNewInProject={(id) => {
            chat.newChat(id);
            setMobileOpen(false);
          }}
          onEditProject={(p) => {
            setMobileOpen(false);
            setProjectOpen(p);
          }}
          activeId={chat.activeId}
          onSelect={(id) => {
            chat.setActiveId(id);
            setMobileOpen(false);
          }}
          onNew={startNew}
          onSearch={() => {
            setMobileOpen(false);
            setSearchOpen(true);
          }}
          onDelete={chat.deleteChat}
          onRename={chat.renameChat}
          onTogglePin={chat.togglePin}
          onMove={chat.moveChat}
          onExport={(id) => {
            const c = chat.conversations.find((x) => x.id === id);
            if (c) downloadFile(`${fileSlug(c.title)}.md`, conversationToMarkdown(c), "text/markdown");
          }}
          onOpenSettings={() => {
            setMobileOpen(false);
            setSettingsOpen(true);
          }}
          onClose={() => (isDesktop ? toggleDesktop(false) : setMobileOpen(false))}
          account={<AccountMenu info={account.info} onSignOut={() => void account.signOut()} />}
        />
      </div>
      {mobileOpen && (
        <button
          type="button"
          aria-label="Close sidebar"
          className="fixed inset-0 z-30 bg-[var(--overlay)] md:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Main column: flat and full height. A private chat gets a dashed line. */}
      {/* While the phone drawer is open, the page behind it is out of reach (modal drawer). */}
      <main
        className={`flex min-w-0 flex-1 flex-col overflow-hidden bg-background ${isPrivate ? "frame-private" : ""}`}
        inert={!isDesktop && mobileOpen}
      >
        <header className="flex h-16 shrink-0 items-center gap-1 px-3 sm:px-4">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open sidebar"
            className={`${iconBtn} md:hidden`}
          >
            <SidebarIcon />
          </button>
          {!desktopOpen && (
            <>
              <button
                type="button"
                onClick={() => toggleDesktop(true)}
                aria-label="Open sidebar"
                title="Open sidebar (⌘B)"
                className={`${iconBtn} hidden md:flex`}
              >
                <SidebarIcon />
              </button>
              <button type="button" onClick={startNew} aria-label="New chat" title="New chat" className={`${iconBtn} hidden md:flex`}>
                <EditIcon size={17} />
              </button>
            </>
          )}
          <ModelPicker
            models={chat.models}
            value={chat.settings.model}
            online={online}
            onChange={(model) => chat.setSettings({ ...chat.settings, model })}
          />
          {activeProject && (
            <button
              type="button"
              onClick={() => setProjectOpen(activeProject)}
              title="Project settings"
              className="flex min-w-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm text-muted hover:bg-hover hover:text-foreground"
            >
              <FolderIcon size={15} />
              <span className="max-w-40 truncate">{activeProject.name}</span>
            </button>
          )}
          <button
            type="button"
            onClick={toggleCanvas}
            aria-pressed={!!chat.canvas?.open && !preview}
            aria-label={chat.canvas ? (chat.canvas.open ? "Close canvas" : "Open canvas") : "New canvas"}
            title={chat.canvas ? `Canvas: ${chat.canvas.title || canvasTitle(chat.canvas.content, chat.canvas.language)}` : "New canvas: a document GTR edits with you"}
            className={`ml-auto ${iconBtn} ${chat.canvas?.open && !preview ? "bg-accent-soft text-accent-ink" : ""}`}
          >
            <CanvasIcon size={18} />
          </button>
          <button
            type="button"
            onClick={togglePrivate}
            aria-pressed={isPrivate}
            aria-label={isPrivate ? "Turn off private chat" : "Private chat"}
            title={isPrivate ? "Leave private chat (⌘⇧P)" : "Private chat: not saved, no memory (⌘⇧P)"}
            className={`flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm transition-colors ${
              isPrivate
                ? "border-transparent bg-accent-soft font-medium text-accent-ink"
                : "border-border text-muted hover:bg-hover hover:text-foreground"
            }`}
          >
            <IncognitoIcon size={16} />
            <span className="hidden sm:inline">Private</span>
          </button>
          <button type="button" onClick={startNew} aria-label="New chat" className={`${iconBtn} md:hidden`}>
            <EditIcon size={17} />
          </button>
        </header>

        {!online && (
          <div className="mx-auto mt-2 mb-2 flex w-full max-w-3xl items-center justify-between gap-3 px-4 sm:px-6">
            <p className="min-w-0 flex-1 truncate rounded-full bg-surface px-4 py-2 text-sm text-muted" title={chat.serverError ?? ""}>
              Can&apos;t reach the model server. {chat.serverError}
            </p>
            <button type="button" onClick={chat.refreshModels} className="shrink-0 rounded-full border border-border px-4 py-2 text-sm hover:bg-hover">
              Retry
            </button>
          </div>
        )}

        {account.info?.announcement && (
          <div className="mx-auto mt-1 mb-2 w-full max-w-3xl px-4 sm:px-6">
            <p role="status" className="rounded-xl border border-border px-4 py-2.5 text-sm leading-5 whitespace-pre-line">
              {account.info.announcement}
            </p>
          </div>
        )}

        {/* One Composer at a fixed tree position, so a draft survives switching between the
            start screen and a chat. The flexible blocks around it center it when empty. */}
        {isEmpty ? (
          <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-end px-4 pb-7 sm:px-6">
            <div className="animate-fade-up px-1">
              <h1 className="text-[28px] leading-[1.25] font-semibold tracking-[-0.02em] sm:text-[36px]">
                <span className="block">{isPrivate ? "Private chat" : greeting()}</span>
                <span className="mt-1 block text-muted/70">{isPrivate ? "Nothing here is saved." : "What’s on your mind?"}</span>
              </h1>
              <p className="mt-4 text-sm leading-6 text-muted">
                {isPrivate
                  ? "This chat does not use memory, and it is gone when you leave it or close the page."
                  : account.info?.user
                    ? "Free and private. Your history stays in this browser."
                    : "Free and private. No account needed, and your history stays in this browser."}
              </p>
            </div>
          </div>
        ) : (
          <MessageList
            conversationId={chat.activeId ?? ""}
            messages={messages}
            isStreaming={chat.isStreaming}
            onRegenerate={chat.regenerate}
            onContinue={chat.continueReply}
            onEdit={chat.editMessage}
            onBranch={chat.switchBranch}
          />
        )}
        <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-4 sm:px-6">
          {nudge && promptEvery > 0 && <SignupNudge signupOpen={account.info?.signup !== "closed"} onDismiss={dismissNudge} />}
          {composer}
          {!isEmpty && (
            <p className="mt-2 text-center text-xs text-muted">
              {isPrivate ? "Private chat: not saved, no memory. " : ""}GTR can make mistakes. Check important info.
            </p>
          )}
        </div>
        {isEmpty && (
          <div className="mx-auto w-full max-w-3xl flex-1 px-4 pb-6 sm:px-6">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => send(s.text, [])}
                  disabled={!online || chat.isStreaming}
                  className="flex flex-col gap-2 rounded-2xl border border-border bg-background px-4 py-3.5 text-left transition-colors hover:bg-surface disabled:pointer-events-none disabled:opacity-50 max-sm:nth-[n+3]:hidden"
                >
                  <span className="flex items-center gap-2 text-[13px] text-muted">
                    <s.icon size={15} />
                    {s.label}
                  </span>
                  <span className="text-[15px] leading-snug font-medium">{s.text}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </main>
      {chat.canvas?.open && !preview && (
        <CanvasPanel canvas={chat.canvas} busy={chat.isStreaming} onChange={setCanvas} onEdit={chat.editCanvas} onStop={chat.stop} />
      )}
      <PreviewPanel dark={theme === "dark" || (theme === "system" && prefersDark)} />
      {(voice.status !== "off" || voice.error) && (
        <VoiceMode
          status={voice.status}
          error={voice.error}
          heard={voice.heard}
          level={voice.level}
          onInterrupt={voice.interrupt}
          onEnd={() => {
            voice.stop();
            chat.stop();
          }}
        />
      )}

      <ProjectDialog
        project={projectOpen}
        onSave={chat.saveProject}
        onDelete={chat.deleteProject}
        onClose={() => setProjectOpen(null)}
      />
      <SettingsPage
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={chat.settings}
        onChange={chat.setSettings}
        theme={theme}
        onThemeChange={setTheme}
        serverError={chat.serverError}
        onRetryServer={chat.refreshModels}
        onClearAll={chat.clearAll}
        conversations={chat.conversations}
        onImport={chat.importChats}
        memories={chat.memories}
        onDeleteMemory={chat.deleteMemory}
        onClearMemories={chat.clearMemories}
        onShowShortcuts={() => {
          setSettingsOpen(false);
          setShortcutsOpen(true);
        }}
      />
      <SearchDialog
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        conversations={chat.conversations}
        onSelect={(id) => chat.setActiveId(id)}
      />
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
