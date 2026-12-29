"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, type ReactNode } from "react";

import { CloseIcon } from "./icons";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Hide the visible heading (it stays as the accessible name). */
  hideTitle?: boolean;
  /** Tailwind width/position classes for the panel. */
  className?: string;
  children: ReactNode;
}

/**
 * A native <dialog> opened with showModal(): the browser handles the focus trap,
 * Esc, and the backdrop. Clicking the backdrop closes it, but only when the press
 * started there too (dragging a text selection out of the dialog must not close it).
 */
export function Modal({ open, onClose, title, hideTitle, className = "", children }: ModalProps) {
  const t = useTranslations("ui.modal");
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // React's autoFocus fires while the dialog is still hidden, so focus the marked field here.
      d.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onPointerDown={(e) => (pressedBackdrop.current = e.target === ref.current)}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === ref.current) onClose();
        pressedBackdrop.current = false;
      }}
      aria-labelledby={titleId}
      className={`m-auto rounded-2xl border border-border bg-background p-0 text-foreground shadow-pop backdrop:backdrop-blur-[3px] ${
        className || "w-[min(32rem,calc(100vw-2rem))]"
      }`}
    >
      {open && (
        <div className="flex max-h-[85dvh] flex-col">
          <div className={`flex items-center justify-between px-6 pt-5 pb-1 ${hideTitle ? "sr-only" : ""}`}>
            <h2 id={titleId} className="text-lg font-semibold tracking-tight">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("close", { value: title.toLowerCase() })}
              className="flex h-8 w-8 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
            >
              <CloseIcon size={16} />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
