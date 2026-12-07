"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { ShieldIcon, SignOutIcon, UserIcon } from "@/components/ui/icons";
import { useDesktopAccount } from "@/hooks/use-desktop-account";
import type { SessionInfo } from "@/lib/accounts/types";

import { DesktopSignIn } from "./desktop-sign-in";
import { Avatar } from "./ui";

const rowBtn = "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-hover";

/**
 * The sidebar's account row: "Sign in" / "Sign up" for guests, or the signed-in person with a
 * menu (Account, Admin panel, Sign out). Nothing when accounts are off. In NeuralGTR Desktop the app signs in to a
 * NeuralGTR service instead (docs/product/desktop.md#signing-in): "Sign in" opens its dialog, and Account opens the
 * service's account page in the browser.
 */
export function AccountMenu({
  info,
  error,
  onRetry,
  onSignOut,
}: {
  info: SessionInfo | null;
  /** Why the last session check failed (useAccount), if it did. */
  error?: string | null;
  onRetry: () => void;
  onSignOut: () => void;
}) {
  const t = useTranslations("account.accountMenu");
  const [open, setOpen] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const desktop = useDesktopAccount();
  const onDesktop = desktop.account !== null;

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

  if (desktop.account?.status === "signed-in" && !info?.user) {
    // The app is signed in, but the service didn't say who (down, unreachable, failing): signing in again wouldn't
    // help, so say what happened and offer to ask again. Nothing syncs until it answers.
    if (!info) return null;
    return (
      <div role="status" className="px-1 pb-1">
        <p className="px-2 pb-2 text-xs leading-5 text-muted">
          {t("serviceUnavailable", { email: desktop.account.user.email, host: hostOf(desktop.account.server) })}
          {error ? ` ${error}` : ""}
        </p>
        <button type="button" onClick={onRetry} className="w-full rounded-full border border-border px-3 py-2 text-center text-sm hover:bg-hover">
          {t("tryAgain")}
        </button>
      </div>
    );
  }

  if (onDesktop && (!info?.user || desktop.account?.status !== "signed-in")) {
    return (
      <div className="px-1 pb-1">
        <button
          type="button"
          onClick={() => {
            // One click: the browser opens on the service and the dialog only says to finish there.
            if (desktop.account?.server && desktop.account.status === "signed-out") void desktop.signIn();
            setSigningIn(true);
          }} className="w-full rounded-full border border-border px-3 py-2 text-center text-sm hover:bg-hover">
          {t("signIn")}
        </button>
        <DesktopSignIn open={signingIn} onClose={() => setSigningIn(false)} desktop={desktop} />
      </div>
    );
  }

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
        <Avatar name={u.name} email={u.email} size={24} />
        <span className="min-w-0 flex-1 truncate text-left">{u.name || u.email}</span>
        {u.role === "admin" && <span className="text-[11px] text-muted">{t("admin")}</span>}
      </button>
      {open && (
        // A compact account menu, kept distinct from the message box's + menu (one-line items, plain icons).
        // Any item click closes it (the Account link navigates in place, so nothing else would).
        <div
          role="menu"
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('[role="menuitem"]')) setOpen(false);
          }}
          className="animate-fade-up absolute right-0 bottom-full left-0 z-50 mb-1.5 rounded-xl border border-border bg-background py-1 shadow-pop">
          <p className="truncate px-3 pt-1.5 pb-2 text-xs text-muted">{u.email}</p>
          {/* In NeuralGTR Desktop too: the main process sends the page's account requests to the service. */}
          <Link role="menuitem" href="/account" className={menuItem}>
            <UserIcon size={16} />
            {t("account")}
          </Link>
          {u.role === "admin" && info.adminUrl && (
            // In NeuralGTR Desktop the console lives on the service (the app's own server has no /admin), so it
            // opens there, in the browser.
            <a
              role="menuitem"
              href={desktop.account?.server ? new URL(info.adminUrl, desktop.account.server).href : info.adminUrl}
              {...(desktop.account?.server ? { target: "_blank", rel: "noreferrer" } : {})}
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

const hostOf = (server: string) => {
  try {
    return new URL(server).host;
  } catch {
    return server;
  }
};

const menuItem = "flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm transition-colors hover:bg-hover max-md:h-11";

/**
 * The optional sign-up prompt for guests: after every few messages (Admin -> Settings), a
 * small card above the message box. Chatting never needs it; "Not now" hides it until next time.
 */
export function SignupNudge({ signupOpen, onDismiss }: { signupOpen: boolean; onDismiss: () => void }) {
  const t = useTranslations("account.accountMenu");
  return (
    <div role="status" className="mx-auto mb-2 flex w-full max-w-3xl flex-col gap-3 rounded-2xl border border-border bg-background px-4 py-3 shadow-soft sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{t("enjoyingNeuralgtr")}</p>
        <p className="text-sm leading-5 text-muted">
          {signupOpen ? t("createAFreeAccount") : t("signIn")} {t("toKeepYourChats")}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <button type="button" onClick={onDismiss} className="rounded-full px-3 py-2 text-sm text-muted hover:bg-hover hover:text-foreground">
          {t("notNow")}
        </button>
        <Link href="/login" onClick={onDismiss} className="rounded-full border border-border px-4 py-2 text-sm hover:bg-hover">
          {t("signIn")}
        </Link>
        {signupOpen && (
          <Link href="/login?mode=signup" onClick={onDismiss} className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:opacity-90">
            {t("signUp")}
          </Link>
        )}
      </div>
    </div>
  );
}
