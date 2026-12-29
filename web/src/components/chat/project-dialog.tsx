"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { CheckIcon, UsersIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { createId } from "@/lib/chat/conversation-store";
import { PROJECT_COLORS, PROJECT_ICONS, type ProjectColorId, type ProjectIconId } from "@/lib/chat/project-look";
import type { Project } from "@/types/chat";

import { PROJECT_ICON_COMPONENTS, ProjectTile } from "./project-tile";

interface ProjectDialogProps {
  /** The project to edit, `"new"` to create one, null when closed. */
  project: Project | "new" | null;
  onSave: (project: Project) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
  /** Opens the project's sharing (people, leaving); undefined where projects can't be shared. */
  onPeople?: (id: string) => void;
}

const input =
  "w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition-colors placeholder:text-muted/70 focus:border-muted";

/**
 * Making a project, and later its look, name, description and instructions, and deleting it. Files, memory, knowledge
 * and Code are on the project's page (components/chat/project-home.tsx). Everyone in a shared project may change
 * these; only its owner deletes it (members leave it from the share dialog).
 */
export function ProjectDialog(props: ProjectDialogProps) {
  const t = useTranslations("chat.projectDialog");
  return (
    <Modal
      open={!!props.project}
      onClose={props.onClose}
      title={props.project === "new" ? t("newProject") : t("project")}
      className="w-[min(36rem,calc(100vw-2rem))]"
    >
      {/* Mounted only while open, so the form starts from the project each time. */}
      {props.project && <ProjectForm key={props.project === "new" ? "new" : props.project.id} {...props} project={props.project} />}
    </Modal>
  );
}

function ProjectForm({ project, onSave, onDelete, onClose, onPeople }: ProjectDialogProps & { project: Project | "new" }) {
  const t = useTranslations("chat.projectDialog");
  const existing = project === "new" ? null : project;
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [instructions, setInstructions] = useState(existing?.instructions ?? "");
  const [icon, setIcon] = useState<ProjectIconId | undefined>(existing?.icon);
  const [color, setColor] = useState<ProjectColorId | undefined>(existing?.color);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const shared = existing?.shared;
  const owner = !shared || shared.role === "owner";

  const save = () => {
    if (!name.trim()) return;
    const desc = description.trim().slice(0, 200);
    const base: Project = existing ?? { id: createId(), name: "", instructions: "", files: [], createdAt: Date.now() };
    const { description: _d, icon: _i, color: _c, ...rest } = base;
    void [_d, _i, _c];
    onSave({
      ...rest,
      name: name.trim().slice(0, 80),
      instructions,
      ...(desc ? { description: desc } : {}),
      ...(icon ? { icon } : {}),
      ...(color ? { color } : {}),
      updatedAt: Date.now(),
    });
    onClose();
  };

  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="flex min-h-0 flex-col gap-6 overflow-y-auto px-6 pt-3 pb-6">
        {/* The look, with the tile as it will show. */}
        <div className="flex gap-5 max-sm:flex-col max-sm:gap-4">
          <div className="flex flex-col items-center gap-2 sm:pt-1">
            <ProjectTile icon={icon} color={color} size={76} />
            <span className="max-w-[6.5rem] truncate text-center text-xs text-muted">{name.trim() || t("untitled")}</span>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <Section label={t("icon")}>
              <div role="radiogroup" aria-label={t("icon")} className="grid grid-cols-8 gap-1.5">
                {PROJECT_ICONS.map((id) => {
                  const Icon = PROJECT_ICON_COMPONENTS[id];
                  const on = (icon ?? "folder") === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      aria-label={t("iconName", { id })}
                      title={t("iconName", { id })}
                      onClick={() => setIcon(id === "folder" ? undefined : id)}
                      className={`flex aspect-square items-center justify-center rounded-lg transition-colors ${
                        on ? "bg-foreground text-background" : "text-muted hover:bg-hover hover:text-foreground"
                      }`}
                    >
                      <Icon size={17} />
                    </button>
                  );
                })}
              </div>
            </Section>
            <Section label={t("colour")}>
              <div role="radiogroup" aria-label={t("colour")} className="flex flex-wrap gap-2">
                <Swatch on={!color} label={t("colourName", { id: "none" })} onPick={() => setColor(undefined)} />
                {(Object.keys(PROJECT_COLORS) as ProjectColorId[]).map((id) => (
                  <Swatch key={id} ink={PROJECT_COLORS[id]} on={color === id} label={t("colourName", { id })} onPick={() => setColor(id)} />
                ))}
              </div>
            </Section>
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t("name")}
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} data-autofocus placeholder={t("eGThesis")} className={input} />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t("description")}
            <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} placeholder={t("descriptionPlaceholder")} className={input} />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            <span className="flex items-baseline justify-between gap-3">
              {t("instructions")}
              <span className="text-xs font-normal text-muted">{t("instructionsHint")}</span>
            </span>
            <textarea
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              rows={5}
              placeholder={t("instructionsPlaceholder")}
              className={`${input} min-h-28 resize-y leading-6`}
            />
          </label>
          {!existing && <p className="text-xs leading-5 text-muted">{t("moreOnThePage")}</p>}
        </div>

        {existing && onPeople && (
          <div className="flex items-center gap-3 rounded-xl border border-border px-4 py-3">
            <UsersIcon size={17} className="shrink-0 text-muted" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{t("people")}</p>
              <p className="truncate text-xs text-muted">
                {shared ? (owner ? t("sharedWith", { others: Math.max(0, shared.members - 1) }) : t("sharedBy", { name: shared.ownerName })) : t("onlyYou")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onPeople(existing.id);
              }}
              className="shrink-0 rounded-full border border-border px-3.5 py-1.5 text-sm font-medium hover:bg-hover"
            >
              {shared ? (owner ? t("managePeople") : t("leaveOrView")) : t("invite")}
            </button>
          </div>
        )}

        {existing && owner && (
          <div className="flex items-center gap-3 rounded-xl border border-danger/30 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{t("deleteProject")}</p>
              <p className="text-xs leading-5 text-muted">{shared ? t("deleteSharedHint") : t("deleteHint")}</p>
            </div>
            {confirmDelete ? (
              <div className="flex shrink-0 gap-1.5">
                <button type="button" onClick={() => setConfirmDelete(false)} className="rounded-full px-3 py-1.5 text-sm hover:bg-hover">
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDelete(existing.id);
                    onClose();
                  }}
                  className="rounded-full bg-danger px-3.5 py-1.5 text-sm font-medium text-white"
                >
                  {t("confirmDelete")}
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => setConfirmDelete(true)} className="shrink-0 rounded-full border border-danger/40 px-3.5 py-1.5 text-sm font-medium text-danger hover:bg-danger/10">
                {t("delete")}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-border px-6 py-4">
        <button type="button" onClick={onClose} className="rounded-full px-4 py-2 text-sm font-medium hover:bg-hover">
          {t("cancel")}
        </button>
        <button type="submit" disabled={!name.trim()} className="rounded-full bg-accent px-5 py-2 text-sm font-medium text-accent-foreground disabled:opacity-40">
          {existing ? t("save") : t("create")}
        </button>
      </div>
    </form>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium tracking-wide text-muted uppercase">{label}</span>
      {children}
    </div>
  );
}

function Swatch({ ink, on, label, onPick }: { ink?: string; on: boolean; label: string; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-label={label}
      title={label}
      onClick={onPick}
      className={`flex size-7 items-center justify-center rounded-full ring-offset-2 ring-offset-background transition ${on ? "ring-2 ring-foreground" : "hover:scale-110"} ${
        ink ? "" : "border border-border bg-surface"
      }`}
      style={ink ? { background: ink } : undefined}
    >
      {on && <CheckIcon size={13} className={ink ? "text-white" : "text-muted"} />}
    </button>
  );
}
