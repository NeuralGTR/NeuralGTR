"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";

import { Badge, Button, Notice, inputClass } from "@/components/account/ui";
import { CopyButton } from "@/components/ui/copy-button";
import { FlagIcon, LinkIcon, UsersIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { useDesktopAccount } from "@/hooks/use-desktop-account";
import { shareApi, shareUrl } from "@/lib/sharing/client";
import type { SharedChatDetail } from "@/lib/sharing/types";
import type { Conversation } from "@/types/chat";

interface ShareDialogProps {
  open: boolean;
  onClose: () => void;
  conversation: Conversation | null;
  /** The signed-in account (null for guests: sharing needs an account). */
  meId: string | null;
  /** Accounts are turned on for this server. */
  accountsOn: boolean;
  onShare: (convId: string) => Promise<void>;
  onStop: (convId: string) => Promise<void>;
  onLeave: (convId: string) => Promise<void>;
  onSetLink: (convId: string, on: boolean) => Promise<string | null>;
  onReport: () => void;
}

const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Sharing one chat (docs/product/sharing.md): start sharing, add and remove people by account email,
 * a read-only link, report, and stop sharing or leave. What sharing means is said up front.
 */
export function ShareDialog(props: ShareDialogProps) {
  const t = useTranslations("share.shareDialog");
  const { open, onClose, conversation: c, meId } = props;
  // In NeuralGTR Desktop the chat is shared on the account's service, so the link points there, not at the app.
  const base = useDesktopAccount().account?.server;
  const sharedId = c?.shared?.id;
  const [detail, setDetail] = useState<SharedChatDetail | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  const reload = useCallback(async () => {
    if (!sharedId) return setDetail(null);
    try {
      setDetail(await shareApi.get(sharedId));
    } catch (e) {
      setError(errorOf(e));
    }
  }, [sharedId]);

  useEffect(() => {
    if (!open) return;
    // Loading the people in the chat when the dialog opens is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [open, reload]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorOf(e));
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    setConfirm(false);
    setError(null);
    setEmail("");
    onClose();
  };

  const owner = c?.shared?.role === "owner";
  const title = c?.shared ? (owner ? t("titleShared") : t("titleSharedBy", { name: c.shared.ownerName })) : t("titleShare");

  return (
    <Modal open={open} onClose={close} title={title}>
      <div className="flex flex-col gap-5 overflow-y-auto px-6 pt-2 pb-6">
        {!c || c.private ? (
          <p className="text-sm leading-6 text-muted">{t("privateChatsCanT")}</p>
        ) : !props.accountsOn ? (
          <p className="text-sm leading-6 text-muted">{t("sharingNeedsAccountsWhich")}</p>
        ) : !meId ? (
          <>
            <p className="text-sm leading-6 text-muted">{t("signInToShare")}</p>
            <a href="/login?next=/" className="self-start rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground">
              {t("signIn")}
            </a>
          </>
        ) : !c.shared ? (
          <>
            <p className="text-sm leading-6">{t("turnThisChatInto")}</p>
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm leading-6 text-muted">
              <li>{t("everyoneYouAddSees")}</li>
              <li>{t("eachMessageIsAnswered")}</li>
              <li>{t("theChatIsStored")}</li>
              <li>{t("memoryIsNotUsed")}</li>
              <li>{t("peopleCanReportThe")}</li>
            </ul>
            {error && <Notice>{error}</Notice>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={close}>
                {t("cancel")}
              </Button>
              <Button variant="primary" busy={busy} onClick={() => void run(() => props.onShare(c.id))}>
                {t("shareThisChat")}
              </Button>
            </div>
          </>
        ) : (
          <>
            <section className="flex flex-col gap-2">
              <h3 className="flex items-center gap-2 text-sm font-medium">
                <UsersIcon size={16} /> {t("people")}
              </h3>
              <ul className="divide-y divide-border">
                {(detail?.members ?? []).map((m) => (
                  <li key={m.id} className="flex items-center gap-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">
                        {m.name}
                        {m.id === meId && <span className="text-muted"> {t("you")}</span>}
                      </span>
                      {m.email && <span className="block truncate text-xs text-muted">{m.email}</span>}
                    </span>
                    {m.role === "owner" && <Badge>{t("owner")}</Badge>}
                    {owner && m.role !== "owner" && (
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await shareApi.removeMember(c.shared!.id, m.id);
                            await reload();
                          })
                        }
                      >
                        {t("remove")}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              {owner && (
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!email.trim()) return;
                    void run(async () => {
                      await shareApi.addMember(c.shared!.id, email.trim());
                      setEmail("");
                      await reload();
                    });
                  }}
                >
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t("theirAccountEmail")}
                    aria-label={t("emailOfThePerson")}
                    className={inputClass}
                  />
                  <Button type="submit" variant="primary" busy={busy} disabled={!email.trim()}>
                    {t("add")}
                  </Button>
                </form>
              )}
            </section>

            <section className="flex flex-col gap-2">
              <h3 className="flex items-center gap-2 text-sm font-medium">
                <LinkIcon size={16} /> {t("readOnlyLink")}
              </h3>
              {owner ? (
                detail?.link ? (
                  <>
                    <p className="text-sm leading-5 text-muted">{t("anyoneWithThisLink")}</p>
                    <div className="flex gap-2">
                      <input readOnly value={shareUrl(detail.link, base)} aria-label={t("link")} className={`${inputClass} font-mono text-xs`} onFocus={(e) => e.target.select()} />
                      <CopyButton text={shareUrl(detail.link, base)} label={t("copy")} showText className="shrink-0 rounded-full border border-border px-3 py-2 text-sm hover:bg-hover" />
                    </div>
                    <div className="flex gap-2">
                      <Button variant="ghost" disabled={busy} onClick={() => void run(async () => (await props.onSetLink(c.id, true), reload()))}>
                        {t("newLink")}
                      </Button>
                      <Button variant="ghost" disabled={busy} onClick={() => void run(async () => (await props.onSetLink(c.id, false), reload()))}>
                        {t("turnOff")}
                      </Button>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm leading-5 text-muted">{t("offOnlyThePeople")}</p>
                    <Button disabled={busy} onClick={() => void run(async () => (await props.onSetLink(c.id, true), reload()))}>
                      {t("createLink")}
                    </Button>
                  </div>
                )
              ) : (
                <p className="text-sm leading-5 text-muted">
                  {detail?.linkOn ? t("onAnyoneWithThe") : t("offOnlyThePeople2")}
                </p>
              )}
            </section>

            {error && <Notice>{error}</Notice>}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
              <Button variant="ghost" onClick={props.onReport}>
                <FlagIcon size={15} /> {t("report")}
              </Button>
              {confirm ? (
                <Button
                  variant="danger"
                  busy={busy}
                  onClick={() =>
                    void run(async () => {
                      await (owner ? props.onStop(c.id) : props.onLeave(c.id));
                      close();
                    })
                  }
                >
                  {owner ? t("deleteItForEveryone") : t("leaveAndRemoveMy")}
                </Button>
              ) : (
                <Button variant="danger" onClick={() => setConfirm(true)}>
                  {owner ? t("stopSharing") : t("leaveChat")}
                </Button>
              )}
            </div>
            {confirm && (
              <p className="-mt-2 text-xs leading-5 text-muted">
                {owner
                  ? t("theChatIsDeleted")
                  : t("youLeaveTheChat")}
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
