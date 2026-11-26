"use client";

import { useState } from "react";

import { Modal } from "@/components/ui/modal";
import type { useDesktopAccount } from "@/hooks/use-desktop-account";

import { Avatar, Button, Field, Notice } from "./ui";

/**
 * NeuralGTR Desktop's sign-in dialog (docs/product/desktop.md#signing-in): the service's address, then the code the
 * browser page shows, then one last question before this computer's chats sync to that account.
 */
export function DesktopSignIn({ open, onClose, desktop }: { open: boolean; onClose: () => void; desktop: ReturnType<typeof useDesktopAccount> }) {
  const { account, error } = desktop;
  const [server, setServer] = useState<string | null>(null);
  if (!account) return null;
  const typed = server ?? account.server;
  const close = () => {
    if (account.status !== "signed-out" && account.status !== "signed-in") void desktop.cancel();
    onClose();
  };

  return (
    <Modal open={open} onClose={close} title="Sign in to NeuralGTR">
      <div className="flex flex-col gap-4 px-6 pt-2 pb-6">
        {(account.status === "signed-out" || account.status === "starting") && (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void desktop.signIn(typed);
            }}
          >
            <p className="text-sm leading-6 text-muted">
              Sign in to keep your chats, projects, memories and settings in sync with your account (encrypted), and to run
              scheduled chats. You finish signing in in your browser.
            </p>
            <Field
              label="Service address"
              value={typed}
              onChange={(e) => setServer(e.target.value)}
              placeholder="https://"
              inputMode="url"
              autoComplete="url"
              spellCheck={false}
              data-autofocus
              hint="The NeuralGTR site where you have (or will make) your account."
            />
            <Notice>{error ?? (account.status === "signed-out" ? account.error : null)}</Notice>
            {account.keychain === false && <Notice>Signing in needs the system keychain, which isn&apos;t available.</Notice>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" busy={account.status === "starting"} disabled={!typed.trim() || account.keychain === false}>
                Continue in browser
              </Button>
            </div>
          </form>
        )}

        {account.status === "waiting" && (
          <>
            <p className="text-sm leading-6 text-muted">
              Your browser opened {new URL(account.server).host}. Check that it shows this code, then choose <strong>Sign in the app</strong> there.
            </p>
            <p className="rounded-xl border border-border py-4 text-center font-mono text-2xl tracking-[0.2em]" aria-label="Sign-in code">
              {account.userCode}
            </p>
            <p className="text-xs text-muted">Waiting for the browser… The code works for ten minutes.</p>
            <div className="flex justify-end gap-2">
              <a href={`${account.server}/link?code=${encodeURIComponent(account.userCode)}`} target="_blank" rel="noreferrer" className="rounded-full px-4 py-2 text-sm text-muted hover:bg-hover hover:text-foreground">
                Open the page again
              </a>
              <Button onClick={close}>Cancel</Button>
            </div>
          </>
        )}

        {account.status === "confirm" && (
          <>
            <div className="flex items-center gap-3 rounded-xl border border-border px-4 py-3">
              <Avatar name={account.user.name} email={account.user.email} size={32} />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{account.user.name || account.user.email}</p>
                <p className="truncate text-xs text-muted">{account.user.email}</p>
              </div>
            </div>
            <p className="text-sm leading-6 text-muted">
              Sign in as this account? The chats, projects and memories on this computer will sync to it. If this isn&apos;t your
              account, cancel.
            </p>
            <div className="flex justify-end gap-2">
              <Button onClick={close}>Cancel</Button>
              <Button variant="primary" onClick={() => void desktop.confirm()} data-autofocus>
                Sign in
              </Button>
            </div>
          </>
        )}

        {account.status === "signed-in" && <Notice kind="ok">Signed in as {account.user.email}.</Notice>}
      </div>
    </Modal>
  );
}
