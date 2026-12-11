"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import { Notice } from "@/components/account/ui";
import { UsersIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { projectShareApi } from "@/lib/sharing/projects";
import type { SharedProjectDetail } from "@/lib/sharing/types";
import type { Project } from "@/types/chat";

import { Blocked } from "./share-dialog";
import { InviteForm, PanelFooter, PanelLabel, PeopleList, SharingNotes } from "./share-panel";

const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Sharing a project (docs/product/sharing.md#shared-projects), built like the chat's share dialog: invite by account
 * email (the first invite shares it), who is in it, and what that means. A project has no public link.
 */
export function ProjectShareDialog({
  project,
  meId,
  meName,
  onChanged,
  onClose,
  onShare,
  onUnshare,
}: {
  project: Project | null;
  meId: string | null;
  /** Your name, for your row before the server lists the people. */
  meName: string;
  onClose: () => void;
  onShare: (projectId: string) => Promise<string | null>;
  onUnshare: (projectId: string) => Promise<void>;
  /** After someone is added or removed, so the project's page shows the new people. */
  onChanged: () => void;
}) {
  const t = useTranslations("share.projectShare");
  const sharedId = project?.shared?.id;
  const [detail, setDetail] = useState<SharedProjectDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(
    async (id = sharedId) => {
      if (!id) return setDetail(null);
      try {
        setDetail(await projectShareApi.get(id));
      } catch (e) {
        setError(errorOf(e));
      }
    },
    [sharedId],
  );
  useEffect(() => {
    if (!project) return;
    // Loading who is in the project when the dialog opens is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [project, reload]);

  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onChanged();
      return true;
    } catch (e) {
      setError(errorOf(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    setError(null);
    onClose();
  };

  const owner = !project?.shared || project.shared.role === "owner";
  let body: ReactNode = null;
  if (project && !meId)
    body = (
      <Blocked icon={<UsersIcon size={20} />} text={t("signIn")}>
        <a href="/login?next=/app" className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground">
          {t("signInButton")}
        </a>
      </Blocked>
    );
  else if (project && meId) {
    const members = detail?.members ?? [{ id: meId, name: meName, email: "", role: "owner" as const }];
    body = (
      <>
        {owner && (
          <InviteForm
            busy={busy}
            label={t("email")}
            onInvite={(email) =>
              run(async () => {
                const id = await onShare(project.id);
                if (!id) return;
                await projectShareApi.addMember(id, email);
                await reload(id);
              })
            }
          />
        )}
        <section className="flex flex-col gap-1">
          <PanelLabel>{t("people")}</PanelLabel>
          <PeopleList
            members={members}
            meId={meId}
            canManage={owner}
            busy={busy}
            onRemove={(id) =>
              void run(async () => {
                await projectShareApi.removeMember(project.shared!.id, id);
                await reload();
              })
            }
          />
        </section>
        <SharingNotes open={!project.shared} items={[t("notes.shared"), t("notes.private"), t("notes.chats"), t("notes.stored")]} />
        {error && <Notice>{error}</Notice>}
        <PanelFooter
          busy={busy}
          end={
            project.shared
              ? owner
                ? { label: t("stop"), confirm: t("stopConfirm"), note: t("stopNote"), run: () => void run(async () => (await onUnshare(project.id), close())) }
                : { label: t("leave"), confirm: t("leaveConfirm"), note: t("leaveNote"), run: () => void run(async () => (await onUnshare(project.id), close())) }
              : undefined
          }
          onDone={close}
        />
      </>
    );
  }

  const title = project?.shared && !owner ? t("titleSharedBy", { name: project.shared.ownerName }) : t("title", { name: project?.name ?? "" });
  return (
    <Modal open={!!project} onClose={close} title={title}>
      <div className="flex flex-col gap-5 overflow-y-auto px-6 pt-1 pb-5">{body}</div>
    </Modal>
  );
}
