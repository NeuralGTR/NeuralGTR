"use client";

import { useEffect, useRef, useState } from "react";

import { CheckIcon, ChevronDownIcon } from "@/components/ui/icons";
import type { ModelInfo } from "@/lib/api-client";

interface ModelPickerProps {
  models: ModelInfo[];
  value: string;
  online: boolean;
  onChange: (id: string) => void;
}

/** "32,768-token context · reads images" under a model's name. */
function details(m: ModelInfo): string {
  return [m.context_length && `${m.context_length.toLocaleString()}-token context`, m.vision && "reads images"].filter(Boolean).join(" · ");
}

/**
 * The model menu in the composer toolbar, opening upward. Everyday models are listed first.
 * Research models (tiny ones for experiments, docs/web.md#research-models) sit in their own
 * group, and picking one asks first, so nobody ends up chatting with one by accident.
 */
export function ModelPicker({ models, value, online, onChange }: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Esc closes the menu only (not also stopping a reply).
      e.preventDefault();
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const everyday = models.filter((m) => !m.research);
  const research = models.filter((m) => m.research);
  const current = models.find((m) => m.id === value);
  const label = online ? value || "No model" : "Offline";
  const pick = (id: string) => {
    onChange(id);
    setOpen(false);
    setConfirm(null);
  };

  const row = (m: ModelInfo) => (
    <li key={m.id}>
      <button
        type="button"
        role="option"
        aria-selected={m.id === value}
        onClick={() => (m.research && m.id !== value ? setConfirm(m.id) : pick(m.id))}
        className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-hover aria-selected:bg-accent-soft"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">{m.id}</span>
          {details(m) && <span className="text-xs text-muted">{details(m)}</span>}
        </span>
        {m.id === value && <CheckIcon size={16} className="text-accent-ink" />}
      </button>
      {confirm === m.id && (
        <div className="mx-1 mb-1 rounded-lg border border-border p-3 text-xs leading-5">
          <p>
            <span className="font-medium">{m.id}</span> is a research model: a few million parameters, made to test training,
            not to chat with. Its answers are mostly wrong or nonsense.
          </p>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setConfirm(null)} className="rounded-full px-3 py-1.5 text-muted hover:bg-hover">
              Cancel
            </button>
            <button type="button" onClick={() => pick(m.id)} className="rounded-full border border-border px-3 py-1.5 font-medium hover:bg-hover">
              Use it anyway
            </button>
          </div>
        </div>
      )}
    </li>
  );

  return (
    // The menu is placed against the composer (its nearest positioned box), so it fits on phones.
    <div ref={ref} className="shrink-0">
      <button
        type="button"
        onClick={() => {
          setConfirm(null);
          setOpen((v) => !v);
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Model: ${label}`}
        title={current?.research ? `${label} (research model)` : `Model: ${label}`}
        className="flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm text-muted transition-colors hover:bg-hover hover:text-foreground"
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${online ? (current?.research ? "bg-muted" : "bg-accent") : "bg-danger"}`} aria-hidden />
        <span className="max-w-36 truncate @max-md:hidden">{label}</span>
        {current?.research && <span className="label shrink-0 rounded-full border border-border px-1.5 text-[11px] @max-md:hidden">Research</span>}
        <ChevronDownIcon size={14} className="shrink-0" />
      </button>
      {open && (
        <div className="animate-fade-up absolute right-2 bottom-full z-30 mb-1.5 max-h-[70vh] w-[min(18rem,calc(100%-1rem))] overflow-y-auto rounded-xl border border-border bg-background p-2 shadow-pop">
          <p className="label px-3 pt-1.5 pb-1 text-muted">Model</p>
          {models.length === 0 && (
            <p className="px-3 py-2 text-sm text-muted">{online ? "The server has no model loaded." : "Model server is offline."}</p>
          )}
          <ul role="listbox" aria-label="Model">
            {everyday.map(row)}
          </ul>
          {research.length > 0 && (
            <>
              <div className="my-1.5 border-t border-border" />
              <p className="label px-3 pt-1 text-muted">Research models</p>
              <p className="px-3 pb-1 text-xs leading-5 text-muted">Tiny models for experiments. Not for everyday use.</p>
              <ul role="listbox" aria-label="Research models">
                {research.map(row)}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
