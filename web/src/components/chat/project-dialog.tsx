"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Modal } from "@/components/ui/modal";
import { createId } from "@/lib/chat/conversation-store";
import type { Project } from "@/types/chat";

interface ProjectDialogProps {
  /** The project to edit, `"new"` to create one, null when closed. */
  project: Project | "new" | null;
  onSave: (project: Project) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

const input =
  "w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-muted";

/**
 * Making a project, and its name, description and deletion later. Files, instructions, memory, knowledge and Code
 * are on the project's page (components/chat/project-home.tsx); a new project can start with instructions.
 */
export function ProjectDialog(props: ProjectDialogProps) {
  const t = useTranslations("chat.projectDialog");
  return (
    <Modal open={!!props.project} onClose={props.onClose} title={props.project === "new" ? t("newProject") : t("project")}>
      {/* Mounted only while open, so the form starts from the project each time. */}
      {props.project && <ProjectForm key={props.project === "new" ? "new" : props.project.id} {...props} project={props.project} />}
    </Modal>
  );
}

function ProjectForm({ project, onSave, onDelete, onClose }: ProjectDialogProps & { project: Project | "new" }) {
  const t = useTranslations("chat.projectDialog");
  const existing = project === "new" ? null : project;
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [instructions, setInstructions] = useState(existing?.instructions ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  // A member of a shared project can't rename or delete it; leaving is in the share dialog.
  const member = existing?.shared?.role === "member";

  const save = () => {
    if (!name.trim()) return;
    const desc = description.trim().slice(0, 200);
    const base: Project = existing ?? { id: createId(), name: "", instructions: "", files: [], createdAt: Date.now() };
    const { description: _old, ...rest } = base;
    void _old;
    onSave({ ...rest, name: name.trim().slice(0, 80), instructions, ...(desc ? { description: desc } : {}), updatedAt: Date.now() });
    onClose();
  };

  return (
    <form
      className="flex flex-col gap-4 overflow-y-auto px-6 pt-2 pb-5"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        {t("name")}
        <input value={name} onChange={(e) => setName(e.target.value)} disabled={member} data-autofocus placeholder={t("eGThesis")} className={input} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        {t("description")}
        <input value={description} onChange={(e) => setDescription(e.target.value)} disabled={member} placeholder={t("descriptionPlaceholder")} className={input} />
      </label>
      {!existing && (
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t.rich("instructionsHowTheAssistant", { span: (chunks) => <span className="text-xs font-normal text-muted">{chunks}</span> })}
          <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={4} placeholder={t("none")} className={`${input} resize-none`} />
        </label>
      )}
      {!existing && <p className="text-xs leading-5 text-muted">{t("moreOnThePage")}</p>}
      <div className="flex items-center justify-between gap-2 border-t border-border pt-4">
        {existing && !member ? (
          <button
            type="button"
            onClick={() => (confirmDelete ? (onDelete(existing.id), onClose()) : setConfirmDelete(true))}
            className="rounded-full px-3.5 py-1.5 text-sm text-danger hover:bg-hover"
          >
            {confirmDelete ? (existing.shared ? t("clickAgainShared") : t("clickAgainToDelete")) : t("deleteProject")}
          </button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="rounded-full px-4 py-2 text-sm font-medium hover:bg-hover">
            {t("cancel")}
          </button>
          {!member && (
            <button type="submit" disabled={!name.trim()} className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-40">
              {existing ? t("save") : t("create")}
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
