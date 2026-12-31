"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { ShieldIcon, SignOutIcon } from "@/components/ui/icons";
import type { SessionInfo } from "@/lib/accounts/types";

import { Avatar } from "./ui";

const rowBtn = "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-hover";

/**
 * The sidebar's account row: "Sign in" / "Sign up" for guests, or the signed-in person with a
 * menu (Account, Admin panel, Sign out). Nothing when accounts are off. The account itself is in Settings (docs/product/accounts.md#in-settings).
 */
export function AccountMenu({
  info,
  onSignOut,
}: {
  info: SessionInfo | null;
  onSignOut: () => void;
}) {
  const t = useTranslations("account.accountMenu");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  if (!info || info.mode === "off") return null;

  if (!info.user) {
    return (
      <div className="flex gap-2 px-1 pb-1">
        {info.signup !== "closed" && (
          <Link href="/login?mode=signup" className="flex-1 rounded-full bg-accent px-3 py-2 text-center text-sm font-medium text-accent-foreground hover:opacity-90">
            {t("signUp")}
          </Link>
        )}
        <Link href="/login" className="flex-1 rounded-full border border-border px-3 py-2 text-center text-sm hover:bg-hover">
          {t("signIn")}
        </Link>
      </div>
    );
  }

  const u = info.user;
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="menu" className={rowBtn}>
        <Avatar id={u.id} size={24} />
        <span className="min-w-0 flex-1 truncate text-left">{u.name || u.email}</span>
        {u.role === "admin" && <span className="text-[11px] text-muted">{t("admin")}</span>}
      </button>
      {open && (
        // A compact account menu, kept distinct from the message box's + menu (one-line items, plain icons).
        // Any item click closes it.
        <div
          role="menu"
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('[role="menuitem"]')) setOpen(false);
          }}
          className="animate-fade-up absolute right-0 bottom-full left-0 z-50 mb-1.5 rounded-xl border border-border bg-background py-1 shadow-pop">
          <p className="truncate px-3 pt-1.5 pb-2 text-xs text-muted">{u.email}</p>
          {u.role === "admin" && info.adminUrl && (
            <a
              role="menuitem"
              href={info.adminUrl}
              className={menuItem}
            >
              <ShieldIcon size={16} />
              {t("adminPanel")}
            </a>
          )}
          <div className="my-1 border-t border-border" />
          <button role="menuitem" type="button" onClick={onSignOut} className={`${menuItem} text-danger hover:bg-danger/10`}>
            <SignOutIcon size={16} />
            {t("signOut")}
          </button>
        </div>
      )}
    </div>
  );
}

const menuItem = "flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm transition-colors hover:bg-hover max-md:h-11";

/**
 * The optional sign-up prompt for guests: after every few messages (Admin -> Settings), one quiet line above the
 * message box. Chatting never needs it; **Maybe later** asks again much later, **No thanks** never again here.
 */
export function SignupNudge({ signupOpen, onDismiss }: { signupOpen: boolean; onDismiss: (never: boolean) => void }) {
  const t = useTranslations("account.accountMenu");
  const quiet = "rounded-full px-2 py-1 text-muted hover:bg-hover hover:text-foreground max-md:py-2";
  return (
    <div role="status" className="mx-auto mb-2 flex w-full max-w-3xl flex-wrap items-center gap-x-2 gap-y-1 px-2 text-xs">
      <p className="min-w-0 flex-1 basis-full text-muted sm:basis-0">{t("nudge")}</p>
      <div className="flex shrink-0 items-center gap-1">
        <Link href={signupOpen ? "/login?mode=signup" : "/login"} onClick={() => onDismiss(false)} className="rounded-full px-2 py-1 font-medium text-foreground hover:bg-hover max-md:py-2">
          {signupOpen ? t("signUp") : t("signIn")}
        </Link>
        <button type="button" onClick={() => onDismiss(false)} className={quiet}>
          {t("maybeLater")}
        </button>
        <button type="button" onClick={() => onDismiss(true)} className={quiet}>
          {t("noThanks")}
        </button>
      </div>
    </div>
  );
}
