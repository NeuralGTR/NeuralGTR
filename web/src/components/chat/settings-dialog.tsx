"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { CloseIcon, MonitorIcon, MoonIcon, SunIcon } from "@/components/ui/icons";
import { DEFAULT_SETTINGS } from "@/lib/conversation-store";
import type { Theme } from "@/lib/theme";
import type { ChatSettings } from "@/types/chat";

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  settings: ChatSettings;
  onChange: (settings: ChatSettings) => void;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  serverError: string | null;
  onRetryServer: () => void;
  onClearAll: () => void;
}

const THEMES: { value: Theme; label: string; icon: ReactNode }[] = [
  { value: "system", label: "System", icon: <MonitorIcon size={16} /> },
  { value: "light", label: "Light", icon: <SunIcon size={16} /> },
  { value: "dark", label: "Dark", icon: <MoonIcon size={16} /> },
];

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
  const { open, onClose, settings, onChange } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const pressedBackdrop = useRef(false);
  // Free-form text while typing; clamped to 1-2048 when the field loses focus.
  const [maxTokensDraft, setMaxTokensDraft] = useState<string | null>(null);
  const commitMaxTokens = () => {
    if (maxTokensDraft === null) return;
    const n = Math.round(Number(maxTokensDraft));
    if (maxTokensDraft.trim() && Number.isFinite(n)) set("maxTokens", Math.max(1, Math.min(2048, n)));
    setMaxTokensDraft(null);
  };
  const set = <K extends keyof ChatSettings>(key: K, value: ChatSettings[K]) => onChange({ ...settings, [key]: value });

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const input =
    "w-full rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-muted";

  return (
    <dialog
      ref={ref}
      onClose={() => {
        setConfirmClear(false);
        onClose();
      }}
      onPointerDown={(e) => (pressedBackdrop.current = e.target === ref.current)}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === ref.current) onClose();
        pressedBackdrop.current = false;
      }}
      aria-labelledby="settings-title"
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-2xl border border-border bg-background p-0 text-foreground shadow-[var(--shadow)] backdrop:backdrop-blur-[2px]"
    >
      <div className="flex max-h-[85dvh] flex-col">
        <div className="flex items-center justify-between px-6 pt-5 pb-1">
          <h2 id="settings-title" className="text-lg font-semibold tracking-tight">
            Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-foreground"
          >
            <CloseIcon size={16} />
          </button>
        </div>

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
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm transition-colors ${
                    props.theme === t.value ? "border-foreground bg-surface font-medium" : "border-border hover:bg-hover"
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
              className="w-full accent-[var(--foreground)]"
            />
          </Row>

          <Row title="Max reply length" hint="Upper limit on tokens per reply.">
            <input
              type="number"
              min={1}
              max={2048}
              value={maxTokensDraft ?? settings.maxTokens}
              onChange={(e) => setMaxTokensDraft(e.target.value)}
              onBlur={commitMaxTokens}
              onKeyDown={(e) => e.key === "Enter" && commitMaxTokens()}
              aria-label="Max tokens"
              className={input}
            />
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
              onClick={() =>
                onChange({ ...DEFAULT_SETTINGS, model: settings.model })
              }
              className="self-start text-xs text-muted underline-offset-2 hover:text-foreground hover:underline"
            >
              Reset generation settings
            </button>
          </Row>

          <Row title="Model server" hint={props.serverError ?? "Connected."}>
            <button
              type="button"
              onClick={props.onRetryServer}
              className="self-start rounded-xl border border-border px-3 py-1.5 text-sm hover:bg-hover"
            >
              Reconnect
            </button>
          </Row>

          <Row title="Chat history" hint="Chats are stored only in this browser.">
            {confirmClear ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    props.onClearAll();
                    setConfirmClear(false);
                    onClose();
                  }}
                  className="rounded-xl bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700"
                >
                  Delete all chats
                </button>
                <button type="button" onClick={() => setConfirmClear(false)} className="rounded-xl px-3 py-1.5 text-sm hover:bg-hover">
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="self-start rounded-xl border border-border px-3 py-1.5 text-sm text-red-600 hover:bg-hover"
              >
                Delete all chats…
              </button>
            )}
          </Row>
        </div>
      </div>
    </dialog>
  );
}
