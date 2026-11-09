"use client";

import { useState } from "react";

import { useChat } from "@/hooks/use-chat";
import { useIsClient } from "@/hooks/use-is-client";

import { Composer } from "./composer";
import { MessageList } from "./message-list";
import { Sidebar } from "./sidebar";

export function ChatApp() {
  // Chat state lives in localStorage, so render only in the browser.
  const isClient = useIsClient();
  return isClient ? <ChatView /> : <div className="h-dvh bg-background" />;
}

function ChatView() {
  const chat = useChat();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      <div
        className={`fixed inset-y-0 left-0 z-20 w-72 border-r border-border transition-transform md:static md:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <Sidebar
          conversations={chat.conversations}
          activeId={chat.activeId}
          settings={chat.settings}
          models={chat.models}
          serverError={chat.serverError}
          onSelect={(id) => {
            chat.setActiveId(id);
            setSidebarOpen(false);
          }}
          onNew={() => {
            chat.newChat();
            setSidebarOpen(false);
          }}
          onDelete={chat.deleteChat}
          onSettingsChange={chat.setSettings}
          onRetryServer={chat.refreshModels}
        />
      </div>
      {sidebarOpen && (
        <button aria-label="Close menu" className="fixed inset-0 z-10 bg-black/40 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-border px-4 py-3 md:hidden">
          <button aria-label="Open menu" onClick={() => setSidebarOpen(true)} className="text-lg leading-none">
            ☰
          </button>
          <span className="truncate text-sm font-medium">{chat.active?.title ?? "NeuralGTR"}</span>
        </header>
        <MessageList
          messages={chat.active?.messages ?? []}
          isStreaming={chat.isStreaming}
          lastFinish={chat.lastFinish}
          modelName={chat.settings.model}
        />
        <Composer
          disabled={!!chat.serverError && chat.models.length === 0}
          isStreaming={chat.isStreaming}
          contextLength={chat.models.find((m) => m.id === chat.settings.model)?.context_length}
          onSend={chat.send}
          onStop={chat.stop}
        />
      </main>
    </div>
  );
}
