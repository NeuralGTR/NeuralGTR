"use client";

import { useTranslations } from "next-intl";

import { Modal } from "@/components/ui/modal";
import type { KnowledgeBase } from "@/types/chat";

/** The user's knowledge bases as checkboxes: which ones a chat or a project searches. */
export function KnowledgeChoices({ bases, chosen, fixed = [], onChange }: { bases: KnowledgeBase[]; chosen: string[]; fixed?: string[]; onChange: (ids: string[]) => void }) {
  const t = useTranslations("chat.knowledge");
  return (
    <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
      {bases.map((b) => {
        const locked = fixed.includes(b.id);
        return (
          <li key={b.id}>
            <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2">
              <input
                type="checkbox"
                checked={locked || chosen.includes(b.id)}
                disabled={locked}
                onChange={(e) => onChange(e.target.checked ? [...chosen, b.id] : chosen.filter((id) => id !== b.id))}
                className="size-4 shrink-0 accent-accent"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{b.name}</span>
                <span className="block text-xs text-muted">{locked ? t("fromProject") : t("documents", { count: b.sources.length })}</span>
              </span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}

interface KnowledgePickerProps {
  open: boolean;
  bases: KnowledgeBase[];
  /** The chat's own choice, and what its project adds. */
  chosen: string[];
  fromProject: string[];
  onChange: (ids: string[]) => void;
  onManage: () => void;
  onClose: () => void;
}

/** What this chat searches, opened from the message box's + menu (docs/product/web.md#knowledge-bases). */
export function KnowledgePicker({ open, bases, chosen, fromProject, onChange, onManage, onClose }: KnowledgePickerProps) {
  const t = useTranslations("chat.knowledge");
  return (
    <Modal open={open} onClose={onClose} title={t("title")}>
      <div className="flex flex-col gap-4 overflow-y-auto px-6 pt-1 pb-5">
        <p className="text-sm text-muted">{bases.length ? t("intro") : t("none")}</p>
        {bases.length > 0 && <KnowledgeChoices bases={bases} chosen={chosen} fixed={fromProject} onChange={onChange} />}
        <div className="flex justify-between gap-2">
          <button type="button" onClick={onManage} className="rounded-full border border-border px-4 py-2 text-sm hover:bg-hover">
            {bases.length ? t("manage") : t("make")}
          </button>
          <button type="button" onClick={onClose} className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground">
            {t("done")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
