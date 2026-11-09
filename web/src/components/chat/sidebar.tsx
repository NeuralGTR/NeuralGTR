"use client";

import { useState } from "react";

import type { ModelInfo } from "@/lib/api-client";
import type { ChatSettings, Conversation } from "@/types/chat";

import { SettingsPanel } from "./settings-panel";

interface SidebarProps {
  conversations: Conversation[];
  activeId: string | null;
  settings: ChatSettings;
  models: ModelInfo[];
  serverError: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onSettingsChange: (settings: ChatSettings) => void;
  onRetryServer: () => void;
}

export function Sidebar(props: SidebarProps) {
  const [showSettings, setShowSettings] = useState(false);
  const online = !props.serverError;

  return (
    <aside className="flex h-full w-full flex-col bg-sidebar">
      <div className="flex items-center justify-between p-3">
        <span className="text-sm font-semibold tracking-tight">NeuralGTR</span>
        <button onClick={props.onNew} className="rounded-lg border border-border px-2.5 py-1 text-sm hover:bg-surface">
          New chat
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-2" aria-label="Conversations">
        {props.conversations.map((c) => (
          <div
            key={c.id}
            className={`group flex items-center rounded-lg text-sm ${c.id === props.activeId ? "bg-surface" : "hover:bg-surface/60"}`}
          >
            <button onClick={() => props.onSelect(c.id)} className="flex-1 truncate px-3 py-2 text-left">
              {c.title}
            </button>
            <button
              onClick={() => props.onDelete(c.id)}
              aria-label={`Delete ${c.title}`}
              className="px-2 text-muted opacity-0 hover:text-foreground group-hover:opacity-100 focus:opacity-100"
            >
              ×
            </button>
          </div>
        ))}
      </nav>

      <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className={`h-2 w-2 shrink-0 rounded-full ${online ? "bg-emerald-500" : "bg-red-500"}`} />
          <span className="truncate text-muted" title={props.serverError ?? undefined}>
            {online ? props.settings.model || "connected" : "Model server offline"}
          </span>
        </span>
        {online ? (
          <button onClick={() => setShowSettings((v) => !v)} className="shrink-0 text-muted hover:text-foreground">
            {showSettings ? "Hide settings" : "Settings"}
          </button>
        ) : (
          <button onClick={props.onRetryServer} className="shrink-0 text-muted hover:text-foreground">
            Retry
          </button>
        )}
      </div>
      {showSettings && <SettingsPanel settings={props.settings} models={props.models} onChange={props.onSettingsChange} />}
    </aside>
  );
}
