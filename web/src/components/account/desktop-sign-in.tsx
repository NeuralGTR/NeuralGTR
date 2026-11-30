"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Modal } from "@/components/ui/modal";
import type { useDesktopAccount } from "@/hooks/use-desktop-account";

import { Button, Field, Notice } from "./ui";

const hostOf = (server: string) => {
  try {
    return new URL(server).host;
  } catch {
    return server;
  }
};

/**
 * NeuralGTR Desktop's sign-in dialog (docs/product/desktop.md#signing-in). Sign in opens the browser on the service at
 * once; this only says to finish there, with a way to open the page again or cancel. The address field shows only
 * when the app has no service yet, or the person chooses another.
 */
export function DesktopSignIn({ open, onClose, desktop }: { open: boolean; onClose: () => void; desktop: ReturnType<typeof useDesktopAccount> }) {
  const t = useTranslations("account.desktopSignIn");
  const { account, error } = desktop;
  const [server, setServer] = useState<string | null>(null);
  if (!account) return null;
  const close = () => {
    if (account.status === "waiting") void desktop.cancel();
    setServer(null);
    onClose();
  };
  const choosing = account.status === "signed-out" && (server !== null || !account.server);

  return (
    <Modal open={open} onClose={close} title={account.status === "waiting" ? t("finishSigningInIn") : t("signInToNeuralgtr")}>
      <div className="flex flex-col gap-4 px-6 pt-2 pb-6">
        {account.status === "waiting" && (
          <>
            <p className="text-sm leading-6 text-muted">
              {t("weOpened")} <span className="text-foreground">{hostOf(account.server)}</span> {t.rich("inYourBrowserSign", { strong: (chunks) => <strong className="font-medium text-foreground">{chunks}</strong> })}
            </p>
            <div className="flex items-center gap-2 text-sm text-muted">
              <span className="size-2 animate-pulse rounded-full bg-muted" aria-hidden />
              {t("waitingForYourBrowser")}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => void desktop.reopen()}>
                {t("openThePageAgain")}
              </Button>
              <Button onClick={close}>{t("cancel")}</Button>
            </div>
          </>
        )}

        {account.status === "signed-out" && !choosing && (
          <>
            <p className="text-sm leading-6 text-muted">
              {t("signInToSync")}
            </p>
            <Notice>{error ?? account.error}</Notice>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" onClick={() => setServer(account.server)} className="text-sm text-muted underline-offset-4 hover:text-foreground hover:underline">
                {t("useAnotherServer")}
              </button>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={close}>
                  {t("cancel")}
                </Button>
                <Button variant="primary" onClick={() => void desktop.signIn()} data-autofocus>
                  {t("signInWithBrowser")}
                </Button>
              </div>
            </div>
          </>
        )}

        {choosing && (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void desktop.signIn(server ?? "").then(() => setServer(null));
            }}
          >
            <Field
              label={t("serverAddress")}
              value={server ?? ""}
              onChange={(e) => setServer(e.target.value)}
              placeholder={t("https")}
              inputMode="url"
              autoComplete="url"
              spellCheck={false}
              data-autofocus
              hint={t("theNeuralgtrSiteWhere")}
            />
            <Notice>{error ?? (account.status === "signed-out" ? account.error : null)}</Notice>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={account.server ? () => setServer(null) : close}>
                {account.server ? t("back") : t("cancel")}
              </Button>
              <Button type="submit" variant="primary" disabled={!server?.trim()}>
                {t("signInWithBrowser")}
              </Button>
            </div>
          </form>
        )}

        {account.keychain === false && account.status !== "signed-in" && (
          <p className="text-xs text-muted">{t("thisComputerSKeychain")}</p>
        )}
        {account.status === "signed-in" && <Notice kind="ok">{t("signedInAs", { email: account.user.email })}</Notice>}
      </div>
    </Modal>
  );
}
