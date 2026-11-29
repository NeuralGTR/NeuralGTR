"use client";

import { useTranslations } from "next-intl";

import { Modal } from "@/components/ui/modal";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("shortcuts");
  // Mac keys are symbols; elsewhere the key names come from the catalog.
  const mod = isMac ? "⌘" : "Ctrl";
  const shift = isMac ? "⇧" : t("keys.shift");
  const shortcuts: { keys: string[]; label: string }[] = [
    { keys: [mod, "O"], label: t("items.newChat") },
    { keys: [mod, shift, "P"], label: t("items.privateChat") },
    { keys: [mod, "K"], label: t("items.searchChats") },
    { keys: [mod, "B"], label: t("items.sidebar") },
    { keys: [mod, "/"], label: t("items.shortcuts") },
    { keys: [t("keys.enter")], label: t("items.send") },
    { keys: [shift, t("keys.enter")], label: t("items.newLine") },
    { keys: [t("keys.esc")], label: t("items.stop") },
  ];
  return (
    <Modal open={open} onClose={onClose} title={t("title")}>
      <ul className="px-6 pt-2 pb-5">
        {shortcuts.map((s) => (
          <li key={s.label} className="flex items-center justify-between gap-4 border-b border-border py-2.5 text-sm last:border-0">
            <span>{s.label}</span>
            <span className="flex gap-1">
              {s.keys.map((k) => (
                <kbd
                  key={k}
                  className="min-w-7 rounded-lg border border-border bg-surface px-1.5 py-0.5 text-center font-sans text-xs text-muted"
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
