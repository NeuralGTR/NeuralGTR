"use client";

import { useState } from "react";

import { Badge, Button, Field, Notice } from "@/components/account/ui";
import { CopyButton } from "@/components/ui/copy-button";
import { useAdminAction, useAdminData } from "@/hooks/use-admin-data";
import { api } from "@/lib/accounts/client";
import type { Invite } from "@/lib/accounts/types";

import { useConsole } from "../console-context";
import { copyBtn } from "../shared";

/** Invite codes for sign-up when Settings -> Sign-up is "Invite only". */
export function Invites() {
  const { can, productUrl } = useConsole();
  const manage = can("invites.manage");
  const { data, error, reload } = useAdminData<{ items: Invite[] }>("/api/admin/invites");
  const a = useAdminAction();
  const [form, setForm] = useState({ note: "", maxUses: "1", days: "7" });
  // Read the clock once per visit: render must stay pure.
  const [now] = useState(() => Date.now());
  const link = (code: string) => productUrl(`/login?mode=signup&invite=${code}`);
  return (
    <>
      <p className="mb-4 text-sm leading-5 text-muted">
        Invite codes are needed to sign up when Settings &rarr; Sign-up is set to &quot;Invite only&quot;. Share the link; it opens sign-up with the
        code filled in.
      </p>
      {manage && (
      <form
        className="mb-6 grid gap-3 sm:grid-cols-[1fr_110px_110px_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(async () => {
            await api("/api/admin/invites", { body: { note: form.note, maxUses: form.maxUses, days: form.days || null } });
            setForm({ ...form, note: "" });
            await reload();
            return "Invite created.";
          });
        }}
      >
        <Field label="Note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Who it's for" />
        <Field label="Uses" type="number" min={1} value={form.maxUses} onChange={(e) => setForm({ ...form, maxUses: e.target.value })} />
        <Field label="Days valid" type="number" min={1} value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} placeholder="Forever" />
        <Button type="submit" variant="primary" busy={a.busy}>
          Create invite
        </Button>
      </form>
      )}
      {a.notice}
      {error && <Notice>{error}</Notice>}
      {data && data.items.length === 0 && <p className="text-sm text-muted">No invites yet.</p>}
      <ul className="divide-y divide-border">
        {data?.items.map((i) => {
          const expired = i.expiresAt !== null && i.expiresAt < now;
          const usable = !i.revoked && !expired && i.uses < i.maxUses;
          return (
            <li key={i.code} className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2">
                  <code className="font-mono text-sm font-medium">{i.code}</code>
                  {i.revoked ? <Badge tone="danger">Revoked</Badge> : expired ? <Badge>Expired</Badge> : i.uses >= i.maxUses ? <Badge>Used up</Badge> : <Badge tone="strong">Active</Badge>}
                </p>
                <p className="mt-0.5 text-sm text-muted">
                  {i.note && `${i.note} · `}
                  {i.uses}/{i.maxUses} used · {i.expiresAt ? `${expired ? "expired" : "expires"} ${new Date(i.expiresAt).toLocaleDateString()}` : "never expires"}
                  {i.createdBy && ` · by ${i.createdBy}`}
                </p>
              </div>
              {usable && manage && (
                <div className="flex gap-2">
                  <CopyButton text={link(i.code)} label="Copy link" showText className={copyBtn} />
                  <Button
                    variant="ghost"
                    onClick={() =>
                      void a.run(async () => {
                        await api(`/api/admin/invites/${encodeURIComponent(i.code)}`, { method: "DELETE" });
                        await reload();
                      })
                    }
                  >
                    Revoke
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
