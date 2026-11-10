"use client";

import { Modal } from "@/components/ui/modal";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const mod = isMac ? "⌘" : "Ctrl";
const shift = isMac ? "⇧" : "Shift";

export const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: [mod, shift, "O"], label: "New chat" },
  { keys: [mod, shift, "P"], label: "Private chat on or off" },
  { keys: [mod, "K"], label: "Search chats" },
  { keys: [mod, "B"], label: "Show or hide the sidebar" },
  { keys: [mod, "/"], label: "Keyboard shortcuts" },
  { keys: ["Enter"], label: "Send message" },
  { keys: [shift, "Enter"], label: "New line" },
  { keys: ["Esc"], label: "Stop the reply, or close a dialog" },
];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Keyboard shortcuts">
      <ul className="px-6 pt-2 pb-5">
        {SHORTCUTS.map((s) => (
          <li key={s.label} className="flex items-center justify-between gap-4 border-b border-border py-2.5 text-sm last:border-0">
            <span>{s.label}</span>
            <span className="flex gap-1">
              {s.keys.map((k) => (
                <kbd
                  key={k}
                  className="min-w-7 rounded-md border border-border bg-surface px-1.5 py-0.5 text-center font-sans text-xs text-muted"
                >
                  {k}
                </kbd>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
