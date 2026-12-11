"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { Avatar } from "@/components/account/ui";
import { CopyButton } from "@/components/ui/copy-button";
import { ChevronDownIcon, CloseIcon, GlobeIcon, LinkIcon, ShieldIcon } from "@/components/ui/icons";

/**
 * The pieces every share dialog is built from (docs/product/sharing.md): inviting by account email, the people with
 * access, general access (only the people added, or anyone with the link), and how sharing works, folded.
 * A chat and a project share the same way, so they look the same.
 */

export interface PanelMember {
  id: string;
  name: string;
  email: string;
  role: "owner" | "member";
}

/** The email box with its Invite button. Inviting the first person also starts sharing, so there's no extra step. */
export function InviteForm({ busy, onInvite, label }: { busy: boolean; onInvite: (email: string) => Promise<boolean>; label: string }) {
  const t = useTranslations("share.panel");
  const [email, setEmail] = useState("");
  return (
    <form
      className="flex items-center gap-2 rounded-2xl border border-border bg-background p-1.5 pl-4 transition-colors focus-within:border-muted"
      onSubmit={(e) => {
        e.preventDefault();
        const v = email.trim();
        if (v) void onInvite(v).then((ok) => ok && setEmail(""));
      }}
    >
      <input
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder={t("invitePlaceholder")}
        aria-label={label}
        data-autofocus
        className="min-w-0 flex-1 bg-transparent py-1.5 text-sm outline-none"
      />
      <button type="submit" disabled={busy || !email.trim()} className="shrink-0 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-accent-foreground transition-opacity disabled:opacity-40">
        {t("invite")}
      </button>
    </form>
  );
}

/** Who has access: avatars, names and the owner's view of emails; the owner removes people with the ×. */
export function PeopleList({
  members,
  meId,
  canManage,
  busy,
  onRemove,
}: {
  members: PanelMember[];
  meId: string;
  canManage: boolean;
  busy: boolean;
  onRemove: (id: string) => void;
}) {
  const t = useTranslations("share.panel");
  return (
    <ul className="flex flex-col">
      {members.map((m) => (
        <li key={m.id} className="group flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-surface">
          <Avatar id={m.id} size={32} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">
              {m.name}
              {m.id === meId && <span className="font-normal text-muted"> {t("you")}</span>}
            </span>
            {m.email && <span className="block truncate text-xs text-muted">{m.email}</span>}
          </span>
          {m.role === "owner" ? (
            <span className="shrink-0 text-xs text-muted">{t("owner")}</span>
          ) : canManage ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onRemove(m.id)}
              aria-label={t("remove", { name: m.name })}
              title={t("remove", { name: m.name })}
              className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:bg-hover hover:text-foreground focus:opacity-100 max-md:opacity-100"
            >
              <CloseIcon size={15} />
            </button>
          ) : (
            <span className="shrink-0 text-xs text-muted">{t("member")}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * General access: only the people added, or anyone with the read-only link. The owner switches it (turning the link
 * on starts sharing if it hasn't yet); everyone else sees which it is.
 */
export function GeneralAccess({
  linkOn,
  url,
  canManage,
  busy,
  onChange,
  onNewLink,
  hint,
}: {
  linkOn: boolean;
  /** The link, for the owner while it's on. */
  url: string | null;
  canManage: boolean;
  busy: boolean;
  onChange: (on: boolean) => void;
  onNewLink: () => void;
  /** What the link lets people do (it differs for a chat and a project). */
  hint: string;
}) {
  const t = useTranslations("share.panel");
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3 px-2">
        <span className={`flex size-8 shrink-0 items-center justify-center rounded-full ${linkOn ? "bg-accent-soft text-accent-ink" : "bg-surface text-muted"}`}>
          {linkOn ? <GlobeIcon size={16} /> : <ShieldIcon size={16} />}
        </span>
        <span className="min-w-0 flex-1">
          {canManage ? (
            <span className="relative inline-flex items-center">
              <select
                value={linkOn ? "link" : "people"}
                disabled={busy}
                onChange={(e) => onChange(e.target.value === "link")}
                aria-label={t("generalAccess")}
                className="appearance-none bg-transparent pr-5 text-sm font-medium outline-none"
              >
                <option value="people">{t("onlyPeople")}</option>
                <option value="link">{t("anyoneWithLink")}</option>
              </select>
              <ChevronDownIcon size={14} className="pointer-events-none absolute right-0 text-muted" />
            </span>
          ) : (
            <span className="block text-sm font-medium">{linkOn ? t("anyoneWithLink") : t("onlyPeople")}</span>
          )}
          <span className="block text-xs leading-5 text-muted">{linkOn ? hint : t("onlyPeopleHint")}</span>
        </span>
      </div>
      {canManage && linkOn && url && (
        <div className="flex items-center gap-2 rounded-2xl border border-border bg-surface p-1.5 pl-3">
          <LinkIcon size={15} className="shrink-0 text-muted" />
          <input readOnly value={url} aria-label={t("link")} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 bg-transparent font-mono text-xs text-muted outline-none" />
          <button type="button" disabled={busy} onClick={onNewLink} className="shrink-0 rounded-xl px-2.5 py-1.5 text-xs text-muted hover:bg-hover hover:text-foreground">
            {t("newLink")}
          </button>
          <CopyButton text={url} label={t("copyLink")} showText className="shrink-0 rounded-xl bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground" />
        </div>
      )}
    </div>
  );
}

/** What sharing means, folded under one line so the dialog stays short; open by default before anything is shared. */
export function SharingNotes({ items, open = false }: { items: string[]; open?: boolean }) {
  const t = useTranslations("share.panel");
  return (
    <details open={open} className="group rounded-2xl bg-surface px-4 py-3 text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-muted marker:hidden hover:text-foreground">
        <ShieldIcon size={15} />
        <span className="flex-1">{t("howItWorks")}</span>
        <ChevronDownIcon size={14} className="transition-transform group-open:rotate-180" />
      </summary>
      <ul className="mt-2.5 flex list-disc flex-col gap-1.5 pl-5 text-[13px] leading-5 text-muted">
        {items.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    </details>
  );
}

/** A heading above a part of the dialog. */
export function PanelLabel({ children }: { children: ReactNode }) {
  return <h3 className="px-2 text-xs font-medium tracking-wide text-muted uppercase">{children}</h3>;
}

/** The bottom row: Report and the end-sharing action on the left (confirmed in place), Done on the right. */
export function PanelFooter({
  busy,
  onReport,
  end,
  onDone,
}: {
  busy: boolean;
  onReport?: () => void;
  /** Stop sharing (owner) or leave (member): its label, the confirm label and what happens. */
  end?: { label: string; confirm: string; note: string; run: () => void };
  onDone: () => void;
}) {
  const t = useTranslations("share.panel");
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-4">
      {confirm && end && <p className="text-xs leading-5 text-muted">{end.note}</p>}
      <div className="flex flex-wrap items-center gap-1">
        {onReport && (
          <button type="button" onClick={onReport} className="rounded-full px-3 py-2 text-sm text-muted hover:bg-hover hover:text-foreground">
            {t("report")}
          </button>
        )}
        {end &&
          (confirm ? (
            <>
              <button type="button" disabled={busy} onClick={end.run} className="rounded-full bg-[var(--danger)] px-3.5 py-2 text-sm font-medium text-white disabled:opacity-50">
                {end.confirm}
              </button>
              <button type="button" onClick={() => setConfirm(false)} className="rounded-full px-3 py-2 text-sm text-muted hover:bg-hover">
                {t("cancel")}
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirm(true)} className="rounded-full px-3 py-2 text-sm text-danger hover:bg-hover">
              {end.label}
            </button>
          ))}
        <button type="button" onClick={onDone} className="ml-auto rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background">
          {t("done")}
        </button>
      </div>
    </div>
  );
}
