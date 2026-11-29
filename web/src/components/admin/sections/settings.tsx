"use client";

import { useState } from "react";

import { Badge, Button, Notice, Row, inputClass } from "@/components/account/ui";
import { useAdminAction, useAdminData } from "@/hooks/use-admin-data";
import { api } from "@/lib/accounts/client";
import type { AdminSettings } from "@/lib/accounts/types";

import { useConsole } from "../console-context";
import { Loading, selectClass } from "../shared";

/** Site settings: sign-up, limits, the announcement. Only admins may change them. */
export function SettingsSection() {
  const { can } = useConsole();
  const manage = can("settings.manage");
  const { data, error, reload } = useAdminData<{ settings: AdminSettings; env: { mode: string; adminEmails: boolean } }>("/api/admin/settings");
  const [draft, setDraft] = useState<AdminSettings | null>(null);
  const a = useAdminAction();
  if (error) return <Notice>{error}</Notice>;
  if (!data) return <Loading />;
  const s = draft ?? data.settings;
  const set = (patch: Partial<AdminSettings>) => setDraft({ ...s, ...patch });
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(data.settings);

  return (
    <fieldset disabled={!manage} className="contents">
      <Row title="Accounts mode" hint={<>Set on the server with <code>NEURALGTR_ACCOUNTS</code> (off, optional, required). Restart to change it.</>}>
        <Badge tone="strong">{data.env.mode}</Badge>
      </Row>
      <Row
        title="Admin emails"
        hint={
          data.env.adminEmails
            ? "NEURALGTR_ADMIN_EMAILS is set: those addresses are admins when they sign up."
            : "NEURALGTR_ADMIN_EMAILS is not set: the first account became the admin. Set it on a public server."
        }
      />
      <Row title="Sign-up" hint="Who can create an account. Admins can always add people from Users.">
        <select aria-label="Sign-up" value={s.signup} onChange={(e) => set({ signup: e.target.value as AdminSettings["signup"] })} className={selectClass}>
          <option value="open">Open to anyone</option>
          <option value="invite">Invite only</option>
          <option value="closed">Closed</option>
        </select>
      </Row>
      <Row title="Sign-up prompt for guests" hint="Guests can always chat without an account. After this many messages the app offers, once, to sign up or sign in. 0 turns it off.">
        <input
          type="number"
          min={0}
          aria-label="Messages between prompts"
          value={s.signupPromptEvery}
          onChange={(e) => set({ signupPromptEvery: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      <Row title="Daily request limit" hint="Model requests per account per day (UTC). Empty = unlimited. Admins and per-account limits override it.">
        <input
          type="number"
          min={0}
          aria-label="Daily request limit"
          placeholder="Unlimited"
          value={s.dailyLimit ?? ""}
          onChange={(e) => set({ dailyLimit: e.target.value === "" ? null : Number(e.target.value) })}
          className={`${inputClass} w-32 py-2`}
        />
      </Row>
      <Row
        title="Messages per minute"
        hint="Chat messages one account may send per minute; guests are counted by IP address. 0 = no limit. Admins are not limited."
      >
        <input
          type="number"
          min={0}
          aria-label="Messages per minute"
          value={s.perMinute}
          onChange={(e) => set({ perMinute: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      <Row
        title="Replies at the same time"
        hint="Replies one account (or guest IP) may have streaming at once, so a few people can't fill the GPU. 0 = no limit."
      >
        <input
          type="number"
          min={0}
          aria-label="Replies at the same time"
          value={s.concurrent}
          onChange={(e) => set({ concurrent: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      <Row
        title="Model time per 5 hours"
        hint="Minutes of GPU time one account's replies from our hosted models may use in any 5 hours (docs: usage allowance). Own-key models don't count. 0 = no limit."
      >
        <input
          type="number"
          min={0}
          aria-label="Model time per 5 hours, minutes"
          value={s.allowanceWindow}
          onChange={(e) => set({ allowanceWindow: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      <Row title="Model time per week" hint="Minutes of GPU time one account may use in any 7 days. 0 = no weekly limit.">
        <input
          type="number"
          min={0}
          aria-label="Model time per week, minutes"
          value={s.allowanceWeek}
          onChange={(e) => set({ allowanceWeek: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      <Row title="Guest model time per 5 hours" hint="Minutes for each guest network (an address, or an IPv6 /64). Guests have no weekly limit. 0 = no limit.">
        <input
          type="number"
          min={0}
          aria-label="Guest model time per 5 hours, minutes"
          value={s.guestWindow}
          onChange={(e) => set({ guestWindow: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      <Row
        title="Site model time per month"
        hint="GPU hours all hosted replies may use in a UTC month, to stay inside the hosting budget. Guests stop at 80% so accounts keep the rest. Empty = no cap."
      >
        <input
          type="number"
          min={0}
          step="any"
          aria-label="Site model time per month, hours"
          placeholder="No cap"
          value={s.siteMonthHours ?? ""}
          onChange={(e) => set({ siteMonthHours: e.target.value === "" ? null : Number(e.target.value) })}
          className={`${inputClass} w-32 py-2`}
        />
      </Row>
      <Row title="Announcement" hint="A short message shown above the chat for everyone (maintenance, news). Empty hides it." stack>
        <textarea
          value={s.announcement}
          onChange={(e) => set({ announcement: e.target.value })}
          maxLength={500}
          rows={3}
          aria-label="Announcement"
          className={`${inputClass} sm:max-w-xl`}
        />
      </Row>
      {manage && (
      <div className="sticky bottom-0 flex items-center gap-3 border-t border-border bg-background py-4">
        <Button
          variant="primary"
          busy={a.busy}
          disabled={!dirty}
          onClick={() =>
            void a.run(async () => {
              await api("/api/admin/settings", { method: "PATCH", body: draft });
              setDraft(null);
              await reload();
              return "Saved.";
            })
          }
        >
          Save settings
        </Button>
        {dirty && (
          <Button variant="ghost" onClick={() => setDraft(null)}>
            Discard
          </Button>
        )}
        <div className="min-w-0 flex-1">{a.notice}</div>
      </div>
      )}
    </fieldset>
  );
}
