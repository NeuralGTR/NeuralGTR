"use client";

import { useRef, useState, type ReactNode } from "react";

import { MonitorIcon, MoonIcon, SunIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { backupJson, downloadFile, parseBackup } from "@/lib/chat-export";
import { DEFAULT_SETTINGS } from "@/lib/conversation-store";
import type { Theme } from "@/lib/theme";
import type { ChatSettings, Conversation, Memory } from "@/types/chat";

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  settings: ChatSettings;
  onChange: (settings: ChatSettings) => void;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  serverError: string | null;
  onRetryServer: () => void;
  conversations: Conversation[];
  /** Adds chats from a backup; returns how many were new. */
  onImport: (chats: Conversation[]) => number;
  onClearAll: () => void;
  onShowShortcuts: () => void;
  memories: Memory[];
  onDeleteMemory: (id: string) => void;
  onClearMemories: () => void;
}

const THEMES: { value: Theme; label: string; icon: ReactNode }[] = [
  { value: "system", label: "System", icon: <MonitorIcon size={16} /> },
  { value: "light", label: "Light", icon: <SunIcon size={16} /> },
  { value: "dark", label: "Dark", icon: <MoonIcon size={16} /> },
];

const input =
  "w-full rounded-2xl border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-accent/60";
const secondaryBtn = "rounded-full border border-border px-4 py-1.5 text-sm hover:bg-hover";

function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 border-b border-border py-4 last:border-0">
      <div>
        <p className="text-sm font-medium">{title}</p>
        {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

export function SettingsDialog(props: SettingsDialogProps) {
  return (
    <Modal open={props.open} onClose={props.onClose} title="Settings">
      {/* Mounted only while open, so its local state (confirmations, drafts) resets on close. */}
      <SettingsBody {...props} />
    </Modal>
  );
}

function SettingsBody(props: SettingsDialogProps) {
  const { onClose, settings, onChange } = props;
  const [confirmClear, setConfirmClear] = useState(false);
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Free-form text while typing; clamped to 1-8192 when the field loses focus.
  const [maxTokensDraft, setMaxTokensDraft] = useState<string | null>(null);

  const set = <K extends keyof ChatSettings>(key: K, value: ChatSettings[K]) => onChange({ ...settings, [key]: value });
  const commitMaxTokens = () => {
    if (maxTokensDraft === null) return;
    const n = Math.round(Number(maxTokensDraft));
    if (maxTokensDraft.trim() && Number.isFinite(n)) set("maxTokens", Math.max(1, Math.min(8192, n)));
    setMaxTokensDraft(null);
  };

  const saved = props.conversations.filter((c) => c.messages.length > 0);

  const importFile = async (file: File) => {
    try {
      const chats = parseBackup(await file.text());
      const added = props.onImport(chats);
      setImportMsg({
        ok: true,
        text: added ? `Imported ${added} chat${added === 1 ? "" : "s"}.` : "Those chats are already here.",
      });
    } catch (e) {
      setImportMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="overflow-y-auto px-6 pb-4">
      <Row title="Appearance">
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
          {THEMES.map((t) => (
            <button
              key={t.value}
              type="button"
              role="radio"
              aria-checked={props.theme === t.value}
              onClick={() => props.onThemeChange(t.value)}
              className={`flex items-center justify-center gap-2 rounded-full border px-3 py-2 text-sm transition-colors ${
                props.theme === t.value ? "border-transparent bg-accent-soft font-medium text-accent-ink" : "border-border hover:bg-hover"
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </Row>

      <Row title={`Temperature · ${settings.temperature.toFixed(1)}`} hint="Lower is more focused, higher is more creative.">
        <input
          type="range"
          min={0}
          max={1.5}
          step={0.1}
          value={settings.temperature}
          onChange={(e) => set("temperature", Number(e.target.value))}
          aria-label="Temperature"
          className="w-full accent-[var(--accent)]"
        />
      </Row>

      <Row title="Max reply length" hint="Upper limit on tokens per reply. A cut-off reply can be continued.">
        <input
          type="number"
          min={1}
          max={8192}
          value={maxTokensDraft ?? settings.maxTokens}
          onChange={(e) => setMaxTokensDraft(e.target.value)}
          onBlur={commitMaxTokens}
          onKeyDown={(e) => e.key === "Enter" && commitMaxTokens()}
          aria-label="Max tokens"
          className={input}
        />
      </Row>

      <Row title="Automatic web search" hint="GTR searches the web on its own when a question needs current information. The Search button in the message box always searches.">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.autoSearch}
            onChange={(e) => set("autoSearch", e.target.checked)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          Let GTR decide when to search
        </label>
      </Row>

      <Row title="Links" hint="When a message has links, GTR reads those pages first (up to 3) and cites them. Pages are fetched by this app's server.">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.readLinks}
            onChange={(e) => set("readLinks", e.target.checked)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          Read linked pages
        </label>
      </Row>

      <Row title="Code" hint="GTR writes Python and runs it in this browser (Pyodide, sandboxed) for exact math and data work, then answers with the result.">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.codeTool}
            onChange={(e) => set("codeTool", e.target.checked)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          Let GTR run Python
        </label>
      </Row>

      <Row
        title="Memory"
        hint="GTR remembers facts you tell it about yourself and uses them in every chat. Stored only in this browser."
      >
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.memory}
            onChange={(e) => set("memory", e.target.checked)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          Remember things about me
        </label>
        {props.memories.length > 0 ? (
          <>
            <ul className="flex flex-col gap-1">
              {props.memories.map((m) => (
                <li key={m.id} className="flex items-start justify-between gap-2 rounded-2xl bg-surface px-3.5 py-2 text-sm">
                  <span>{m.text}</span>
                  <button
                    type="button"
                    onClick={() => props.onDeleteMemory(m.id)}
                    aria-label={`Forget: ${m.text}`}
                    title="Forget"
                    className="shrink-0 text-xs text-muted hover:text-foreground"
                  >
                    Forget
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" onClick={props.onClearMemories} className={`${secondaryBtn} self-start`}>
              Forget everything
            </button>
          </>
        ) : (
          <p className="text-xs text-muted">Nothing remembered yet.</p>
        )}
      </Row>

      <Row
        title="Voice mode"
        hint="The natural voice (Kokoro) runs in this browser; the first use downloads its model once (330 MB with WebGPU, 90 MB without). Off uses your system's voice."
      >
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.naturalVoice}
            onChange={(e) => set("naturalVoice", e.target.checked)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          Natural voice
        </label>
      </Row>

      <Row title="System prompt" hint="Optional instructions sent at the start of every chat.">
        <textarea
          value={settings.systemPrompt}
          onChange={(e) => set("systemPrompt", e.target.value)}
          rows={3}
          placeholder="None"
          aria-label="System prompt"
          className={`${input} resize-none`}
        />
        <button
          type="button"
          onClick={() => onChange({ ...DEFAULT_SETTINGS, model: settings.model })}
          className="self-start text-xs text-muted underline-offset-2 hover:text-foreground hover:underline"
        >
          Reset generation settings
        </button>
      </Row>

      <Row title="Model server" hint={props.serverError ?? "Connected."}>
        <button type="button" onClick={props.onRetryServer} className={`self-start ${secondaryBtn}`}>
          Reconnect
        </button>
      </Row>

      <Row title="Keyboard shortcuts" hint="Work without the mouse.">
        <button type="button" onClick={props.onShowShortcuts} className={`self-start ${secondaryBtn}`}>
          Show shortcuts
        </button>
      </Row>

      <Row title="Your data" hint="Chats are stored only in this browser. Back them up or move them to another browser.">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!saved.length}
            onClick={() =>
              downloadFile(
                `neuralgtr-chats-${new Date().toISOString().slice(0, 10)}.json`,
                backupJson(saved),
                "application/json",
              )
            }
            className={`${secondaryBtn} disabled:opacity-40`}
          >
            Export all chats
          </button>
          <button type="button" onClick={() => fileInput.current?.click()} className={secondaryBtn}>
            Import chats…
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void importFile(f);
            }}
          />
        </div>
        {importMsg && (
          <p role="status" className={`text-xs ${importMsg.ok ? "text-muted" : "text-danger"}`}>
            {importMsg.text}
          </p>
        )}
        {confirmClear ? (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                props.onClearAll();
                onClose();
              }}
              className="rounded-full bg-danger px-4 py-1.5 text-sm font-medium text-white hover:opacity-90"
            >
              Delete all chats
            </button>
            <button type="button" onClick={() => setConfirmClear(false)} className="rounded-full px-4 py-1.5 text-sm hover:bg-hover">
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmClear(true)} className={`self-start ${secondaryBtn} text-danger`}>
            Delete all chats…
          </button>
        )}
      </Row>
    </div>
  );
}
