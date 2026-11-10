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

export function ModelPicker({ models, value, online, onChange }: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const label = online ? value || "No model" : "Offline";

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex h-9 items-center gap-2 rounded-full px-3.5 text-[15px] font-medium transition-colors hover:bg-hover"
      >
        <span className={`h-2 w-2 rounded-full ${online ? "bg-accent" : "bg-danger"}`} aria-hidden />
        <span className="max-w-[50vw] truncate">{label}</span>
        <ChevronDownIcon size={15} className="text-muted" />
      </button>
      {open && (
        <div className="animate-fade-up absolute top-full left-0 z-30 mt-1.5 w-72 rounded-3xl border border-border bg-background p-2 shadow-pop">
          <p className="label px-3 pt-1.5 pb-1 text-muted">Model</p>
          {models.length === 0 && (
            <p className="px-3 py-2 text-sm text-muted">{online ? "The server has no model loaded." : "Model server is offline."}</p>
          )}
          <ul role="listbox" aria-label="Model">
            {models.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={m.id === value}
                  onClick={() => {
                    onChange(m.id);
                    setOpen(false);
                  }}
                  className="flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left hover:bg-hover aria-selected:bg-accent-soft"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">{m.id}</span>
                    {(m.context_length || m.vision) && (
                      <span className="text-xs text-muted">
                        {[m.context_length && `${m.context_length.toLocaleString()}-token context`, m.vision && "reads images"]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    )}
                  </span>
                  {m.id === value && <CheckIcon size={16} className="text-accent-ink" />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
