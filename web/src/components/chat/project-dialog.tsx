"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { Modal } from "@/components/ui/modal";
import { errorSummary, estimateTokens, readAttachments } from "@/lib/chat/attachments";
import { createId } from "@/lib/chat/conversation-store";
import type { Attachment, KnowledgeBase, Project } from "@/types/chat";

import { AttachmentChip } from "./attachment-chip";
import { KnowledgeChoices } from "./knowledge-picker";

interface ProjectDialogProps {
  /** The project to edit, `"new"` to create one, null when closed. */
  project: Project | "new" | null;
  /** The user's knowledge bases, to choose the ones the project's chats search. */
  bases: KnowledgeBase[];
  onSave: (project: Project) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

const input =
  "w-full rounded-lg border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-muted";

export function ProjectDialog(props: ProjectDialogProps) {
  const t = useTranslations("chat.projectDialog");
  return (
    <Modal open={!!props.project} onClose={props.onClose} title={props.project === "new" ? t("newProject") : t("project")}>
      {/* Mounted only while open, so the form starts from the project each time. */}
      {props.project && <ProjectForm key={props.project === "new" ? "new" : props.project.id} {...props} project={props.project} />}
    </Modal>
  );
}

function ProjectForm({ project, bases, onSave, onDelete, onClose }: ProjectDialogProps & { project: Project | "new" }) {
  const t = useTranslations("chat.projectDialog");
  const existing = project === "new" ? null : project;
  const [name, setName] = useState(existing?.name ?? "");
  const [instructions, setInstructions] = useState(existing?.instructions ?? "");
  const [files, setFiles] = useState<Attachment[]>(existing?.files ?? []);
  const [knowledge, setKnowledge] = useState<string[]>(existing?.knowledge ?? []);
  const [reading, setReading] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const addFiles = async (list: File[]) => {
    setError(null);
    setReading((n) => n + 1);
    const errors = await readAttachments(list, {
      onStart: (count) => setReading((n) => n + count - 1),
      onRead: (a) => setFiles((l) => [...l, a]),
      onDone: () => setReading((n) => n - 1),
    });
    setError(errorSummary(errors));
  };

  const save = () => {
    if (!name.trim()) return;
    onSave({
      id: existing?.id ?? createId(),
      name: name.trim().slice(0, 80),
      instructions,
      files,
      ...(knowledge.length ? { knowledge } : {}),
      createdAt: existing?.createdAt ?? Date.now(),
    });
    onClose();
  };

  const tokens = estimateTokens(files.map((f) => f.text).join(""));
  return (
    <div className="flex flex-col gap-4 overflow-y-auto px-6 pt-2 pb-5">
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        {t("name")}
        <input value={name} onChange={(e) => setName(e.target.value)} data-autofocus placeholder={t("eGThesis")} className={input} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        {t.rich("instructionsHowTheAssistant", { span: (chunks) => <span className="text-xs font-normal text-muted">{chunks}</span> })}
        <textarea
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          rows={4}
          placeholder={t("none")}
          className={`${input} resize-none`}
        />
      </label>
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">{t("files")}</p>
        <p className="text-xs text-muted">
          {t("theAssistantReadsThese")}
          {files.length > 0 && t("aboutTokens", { value: tokens })}
        </p>
        {(files.length > 0 || reading > 0) && (
          <div className="flex flex-wrap gap-2">
            {files.map((f) => (
              <AttachmentChip key={f.id} attachment={f} onRemove={() => setFiles((l) => l.filter((x) => x.id !== f.id))} />
            ))}
            {reading > 0 && <span className="px-2 py-2 text-xs text-muted">{t("reading")}</span>}
          </div>
        )}
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          className="self-start rounded-full border border-border px-4 py-1.5 text-sm hover:bg-hover"
        >
          {t("addFiles")}
        </button>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          accept=".zip,application/zip,.pdf,.docx,.xlsx,.txt,.md,.csv,.json,.jsonl,.yaml,.yml,.xml,.html,.py,.js,.ts,.tsx,.jsx,.java,.go,.rs,.c,.cpp,.h,.cs,.rb,.php,.sh,.sql,.swift,.kt,text/*,application/pdf,application/json"
          onChange={(e) => {
            void addFiles(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
      {bases.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm font-medium">{t("knowledge")}</p>
          <p className="text-xs text-muted">{t("knowledgeHint")}</p>
          <KnowledgeChoices bases={bases} chosen={knowledge} onChange={setKnowledge} />
        </div>
      )}
      <div className="flex items-center justify-between gap-2 border-t border-border pt-4">
        {existing ? (
          <button
            type="button"
            onClick={() => (confirmDelete ? (onDelete(existing.id), onClose()) : setConfirmDelete(true))}
            className="rounded-full px-3.5 py-1.5 text-sm text-danger hover:bg-hover"
          >
            {confirmDelete ? t("clickAgainToDelete") : t("deleteProject")}
          </button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="rounded-full px-4 py-2 text-sm font-medium hover:bg-hover">
            {t("cancel")}
          </button>
          <button
            type="button"
            onClick={save}
            disabled={!name.trim() || reading > 0}
            className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-40"
          >
            {existing ? t("save") : t("create")}
          </button>
        </div>
      </div>
    </div>
  );
}
