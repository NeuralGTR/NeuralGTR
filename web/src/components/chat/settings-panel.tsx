"use client";

import type { ModelInfo } from "@/lib/api-client";
import type { ChatSettings } from "@/types/chat";

interface SettingsPanelProps {
  settings: ChatSettings;
  models: ModelInfo[];
  onChange: (settings: ChatSettings) => void;
}

export function SettingsPanel({ settings, models, onChange }: SettingsPanelProps) {
  const set = <K extends keyof ChatSettings>(key: K, value: ChatSettings[K]) => onChange({ ...settings, [key]: value });
  const label = "flex flex-col gap-1 text-xs font-medium text-muted";
  const input = "rounded-lg border border-border bg-background px-2 py-1.5 text-sm text-foreground outline-none focus:border-muted";

  return (
    <div className="flex flex-col gap-3 border-t border-border p-3">
      <label className={label}>
        Model
        <select value={settings.model} onChange={(e) => set("model", e.target.value)} className={input}>
          {models.length === 0 && <option value="">No model</option>}
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.id}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        Temperature: {settings.temperature.toFixed(1)}
        <input
          type="range"
          min={0}
          max={1.5}
          step={0.1}
          value={settings.temperature}
          onChange={(e) => set("temperature", Number(e.target.value))}
          className="accent-[var(--accent)]"
        />
      </label>
      <label className={label}>
        Max tokens
        <input
          type="number"
          min={1}
          max={2048}
          value={settings.maxTokens}
          onChange={(e) => set("maxTokens", Math.max(1, Math.min(2048, Number(e.target.value) || 1)))}
          className={input}
        />
      </label>
      <label className={label}>
        System prompt
        <textarea
          value={settings.systemPrompt}
          onChange={(e) => set("systemPrompt", e.target.value)}
          rows={3}
          placeholder="Optional"
          className={`${input} resize-none`}
        />
      </label>
    </div>
  );
}
