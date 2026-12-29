"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import { Notice } from "@/components/account/ui";
import { IncognitoIcon, UsersIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { useDesktopAccount } from "@/hooks/use-desktop-account";
import { shareApi, shareUrl } from "@/lib/sharing/client";
import type { SharedChatDetail } from "@/lib/sharing/types";
import type { Conversation } from "@/types/chat";

import { GeneralAccess, InviteForm, PanelFooter, PanelLabel, PeopleList, SharingNotes } from "./share-panel";

interface ShareDialogProps {
  open: boolean;
  onClose: () => void;
  conversation: Conversation | null;
  /** The signed-in account (null for guests: sharing needs an account). */
  meId: string | null;
  /** Your name, for your row before the server lists the people. */
  meName: string;
  /** Accounts are turned on for this server. */
  accountsOn: boolean;
  /** Shares the chat (or returns its id if it already is). */
  onShare: (convId: string) => Promise<string | null>;
  onStop: (convId: string) => Promise<void>;
  onLeave: (convId: string) => Promise<void>;
  onSetLink: (convId: string, on: boolean, sharedId?: string) => Promise<string | null>;
  onReport: () => void;
  /** The chat's project is shared: one click shares the chat with everyone in it (docs/product/sharing.md#shared-projects). */
  project?: { name: string; members: number; onShare: () => Promise<void> };
}

const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Sharing one chat (docs/product/sharing.md), in one view: invite people by account email, who has access, general
 * access (a read-only link or not), and how sharing works. Inviting someone or turning the link on is what shares
 * it, so there is no separate "start sharing" step; the notes say up front what that means.
 */
export function ShareDialog(props: ShareDialogProps) {
  const t = useTranslations("share.shareDialog");
  const { open, onClose, conversation: c, meId } = props;
  // In NeuralGTR Desktop the chat is shared on the account's service, so the link points there, not at the app.
  const base = useDesktopAccount().account?.server;
  const sharedId = c?.shared?.id;
  const [detail, setDetail] = useState<SharedChatDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(
    async (id = sharedId) => {
      if (!id) return setDetail(null);
      try {
        setDetail(await shareApi.get(id));
      } catch (e) {
        setError(errorOf(e));
      }
    },
    [sharedId],
  );

  useEffect(() => {
    if (!open) return;
    // Loading the people in the chat when the dialog opens is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [open, reload]);

  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await fn();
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

  const owner = !c?.shared || c.shared.role === "owner";
  const title = c?.shared && !owner ? t("titleSharedBy", { name: c.shared.ownerName }) : t("title", { title: c?.title ?? "" });

  let body: ReactNode;
  if (!c || c.private) body = <Blocked icon={<IncognitoIcon size={20} />} text={t("privateChatsCanT")} />;
  else if (!props.accountsOn) body = <Blocked icon={<UsersIcon size={20} />} text={t("sharingNeedsAccountsWhich")} />;
  else if (!meId)
    body = (
      <Blocked icon={<UsersIcon size={20} />} text={t("signInToShare")}>
        <a href="/login?next=/app" className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground">
          {t("signIn")}
        </a>
      </Blocked>
    );
  else {
    const members = detail?.members ?? [{ id: meId, name: props.meName, email: "", role: "owner" as const }];
    body = (
      <>
        {owner && (
          <InviteForm
            busy={busy}
            label={t("emailOfThePerson")}
            onInvite={(email) =>
              run(async () => {
                const id = await props.onShare(c.id);
                if (!id) return;
                await shareApi.addMember(id, email);
                await reload(id);
              })
            }
          />
        )}
        {owner && props.project && !c.shared && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(props.project!.onShare)}
            className="flex items-center gap-3 rounded-2xl border border-border px-4 py-3 text-left transition-colors hover:bg-surface disabled:opacity-50"
          >
            <UsersIcon size={18} className="shrink-0 text-muted" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{t("shareWithProject", { project: props.project.name })}</span>
              <span className="block text-xs text-muted">{t("shareWithProjectHint", { members: props.project.members })}</span>
            </span>
          </button>
        )}
        <section className="flex flex-col gap-1">
          <PanelLabel>{t("peopleWithAccess")}</PanelLabel>
          <PeopleList
            members={members}
            meId={meId}
            canManage={owner}
            busy={busy}
            onRemove={(id) =>
              void run(async () => {
                await shareApi.removeMember(c.shared!.id, id);
                await reload();
              })
            }
          />
        </section>
        <section className="flex flex-col gap-2">
          <PanelLabel>{t("generalAccess")}</PanelLabel>
          <GeneralAccess
            linkOn={detail ? (owner ? !!detail.link : detail.linkOn) : false}
            url={detail?.link ? shareUrl(detail.link, base) : null}
            canManage={owner}
            busy={busy}
            hint={t("anyoneWithThisLink")}
            onChange={(on) =>
              void run(async () => {
                const id = on ? await props.onShare(c.id) : c.shared?.id;
                if (!id) return;
                await props.onSetLink(c.id, on, id);
                await reload(id);
              })
            }
            onNewLink={() => void run(async () => (await props.onSetLink(c.id, true), reload()))}
          />
        </section>
        <SharingNotes
          open={!c.shared}
          items={[t("everyoneYouAddSees"), t("eachMessageIsAnswered"), t("theChatIsStored"), t("memoryIsNotUsed"), t("peopleCanReportThe")]}
        />
        {error && <Notice>{error}</Notice>}
        <PanelFooter
          busy={busy}
          onReport={c.shared ? props.onReport : undefined}
          end={
            c.shared
              ? owner
                ? { label: t("stopSharing"), confirm: t("deleteItForEveryone"), note: t("theChatIsDeleted"), run: () => void run(async () => (await props.onStop(c.id), close())) }
                : { label: t("leaveChat"), confirm: t("leaveAndRemoveMy"), note: t("youLeaveTheChat"), run: () => void run(async () => (await props.onLeave(c.id), close())) }
              : undefined
          }
          onDone={close}
        />
      </>
    );
  }

  return (
    <Modal open={open} onClose={close} title={title}>
      <div className="flex flex-col gap-5 overflow-y-auto px-6 pt-1 pb-5">{body}</div>
    </Modal>
  );
}

/** Why this chat can't be shared here, and what to do instead. */
export function Blocked({ icon, text, children }: { icon: ReactNode; text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 py-6 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-surface text-muted">{icon}</span>
      <p className="max-w-xs text-sm leading-6 text-muted">{text}</p>
      {children}
    </div>
  );
}
