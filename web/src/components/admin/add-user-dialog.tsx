"use client";

import { useState } from "react";

import { Button, Field, inputClass } from "@/components/account/ui";
import { CopyButton } from "@/components/ui/copy-button";
import { Modal } from "@/components/ui/modal";
import { useAdminAction } from "@/hooks/use-admin-data";
import { api } from "@/lib/accounts/client";
import { STAFF_ROLES, STAFF_ROLE_INFO } from "@/lib/accounts/permissions";

import { useConsole } from "./console-context";
import { copyBtn } from "./shared";

/** Adds an account without a password: the person gets a one-time set-password link. */
export function AddUserDialog({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: () => void }) {
  const { can, productUrl } = useConsole();
  const a = useAdminAction();
  const empty = { email: "", name: "", staffRole: "" };
  const [form, setForm] = useState(empty);
  const [link, setLink] = useState<string | null>(null);
  const close = () => {
    setForm(empty);
    setLink(null);
    onClose();
  };
  return (
    <Modal open={open} onClose={close} title="Add account" className="w-[min(92vw,440px)]">
      {link ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm leading-5 text-muted">Account created. Send this one-time link to the person so they can set their password (valid 24 hours).</p>
          <code className="rounded-lg border border-border bg-code px-3 py-2 font-mono text-xs break-all">{link}</code>
          <div className="flex gap-2">
            <CopyButton text={link} label="Copy link" showText className={copyBtn} />
            <Button variant="primary" onClick={close}>
              Done
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void a.run(async () => {
              const r = await api<{ resetToken?: string }>("/api/admin/users", {
                body: { email: form.email, name: form.name, password: "", ...(form.staffRole ? { staffRole: form.staffRole } : {}) },
              });
              if (r.resetToken) setLink(productUrl(`/login?reset=${encodeURIComponent(r.resetToken)}`));
              onAdded();
            });
          }}
        >
          <Field label="Email" type="email" required data-autofocus value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Field label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Optional" />
          {can("staff.manage") && (
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Staff role
              <select value={form.staffRole} onChange={(e) => setForm({ ...form, staffRole: e.target.value })} className={inputClass}>
                <option value="">None (a regular account)</option>
                {STAFF_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {STAFF_ROLE_INFO[r].label}
                  </option>
                ))}
              </select>
              {form.staffRole && <span className="text-xs font-normal text-muted">{STAFF_ROLE_INFO[form.staffRole as keyof typeof STAFF_ROLE_INFO].summary}</span>}
            </label>
          )}
          {a.notice}
          <Button type="submit" variant="primary" busy={a.busy} disabled={!form.email} className="mt-1 self-start">
            Create account
          </Button>
        </form>
      )}
    </Modal>
  );
}
