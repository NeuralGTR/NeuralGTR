"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Badge, Button, Notice, Row, inputClass } from "@/components/account/ui";
import { useAdminAction, useAdminData } from "@/hooks/use-admin-data";
import { api } from "@/lib/accounts/client";
import type { AdminSettings } from "@/lib/accounts/types";
import { ROLLOUT_MAX_DAYS } from "@/lib/desktop/rollout";

import { useConsole } from "../console-context";
import { Loading, selectClass } from "../shared";

/** Site settings: sign-up, limits, the announcement. Only admins may change them. */
export function SettingsSection() {
  const t = useTranslations("admin.settings");
  const { can } = useConsole();
  const manage = can("settings.manage");
  const { data, error, reload } = useAdminData<{ settings: AdminSettings; release: string | null; env: { mode: string; adminEmails: boolean } }>("/api/admin/settings");
  const [draft, setDraft] = useState<AdminSettings | null>(null);
  const a = useAdminAction();
  const releaseAction = useAdminAction();
  if (error) return <Notice>{error}</Notice>;
  if (!data) return <Loading />;
  const s = draft ?? data.settings;
  const set = (patch: Partial<AdminSettings>) => setDraft({ ...s, ...patch });
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(data.settings);

  return (
    <fieldset disabled={!manage} className="contents">
      <Row title={t("accountsMode")} hint={<>{t.rich("setOnTheServer", { code: (chunks) => <code>{chunks}</code> })}</>}>
        <Badge tone="strong">{data.env.mode}</Badge>
      </Row>
      <Row
        title={t("adminEmails")}
        hint={
          data.env.adminEmails
            ? t("neuralgtrAdminEmailsIs")
            : t("neuralgtrAdminEmailsIs2")
        }
      />
      <Row title={t("signUp")} hint={t("whoCanCreateAn")}>
        <select aria-label={t("signUp")} value={s.signup} onChange={(e) => set({ signup: e.target.value as AdminSettings["signup"] })} className={selectClass}>
          <option value="open">{t("openToAnyone")}</option>
          <option value="invite">{t("inviteOnly")}</option>
          <option value="closed">{t("closed")}</option>
        </select>
      </Row>
      <Row title={t("signUpPromptFor")} hint={t("guestsCanAlwaysChat")}>
        <input
          type="number"
          min={0}
          aria-label={t("messagesBetweenPrompts")}
          value={s.signupPromptEvery}
          onChange={(e) => set({ signupPromptEvery: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      <Row title={t("dailyRequestLimit")} hint={t("modelRequestsPerAccount")}>
        <input
          type="number"
          min={0}
          aria-label={t("dailyRequestLimit")}
          placeholder={t("unlimited")}
          value={s.dailyLimit ?? ""}
          onChange={(e) => set({ dailyLimit: e.target.value === "" ? null : Number(e.target.value) })}
          className={`${inputClass} w-32 py-2`}
        />
      </Row>
      <Row
        title={t("messagesPerMinute")}
        hint={t("chatMessagesOneAccount")}
      >
        <input
          type="number"
          min={0}
          aria-label={t("messagesPerMinute")}
          value={s.perMinute}
          onChange={(e) => set({ perMinute: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      <Row
        title={t("repliesAtTheSame")}
        hint={t("repliesOneAccountOr")}
      >
        <input
          type="number"
          min={0}
          aria-label={t("repliesAtTheSame")}
          value={s.concurrent}
          onChange={(e) => set({ concurrent: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      <Row
        title={t("modelTimePer5")}
        hint={t("minutesOfGpuTime")}
      >
        <input
          type="number"
          min={0}
          aria-label={t("modelTimePer52")}
          value={s.allowanceWindow}
          onChange={(e) => set({ allowanceWindow: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      <Row title={t("modelTimePerWeek")} hint={t("minutesOfGpuTime2")}>
        <input
          type="number"
          min={0}
          aria-label={t("modelTimePerWeek2")}
          value={s.allowanceWeek}
          onChange={(e) => set({ allowanceWeek: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      <Row title={t("guestModelTimePer")} hint={t("minutesForEachGuest")}>
        <input
          type="number"
          min={0}
          aria-label={t("guestModelTimePer2")}
          value={s.guestWindow}
          onChange={(e) => set({ guestWindow: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      <Row
        title={t("siteModelTimePer")}
        hint={t("gpuHoursAllHosted")}
      >
        <input
          type="number"
          min={0}
          step="any"
          aria-label={t("siteModelTimePer2")}
          placeholder={t("noCap")}
          value={s.siteMonthHours ?? ""}
          onChange={(e) => set({ siteMonthHours: e.target.value === "" ? null : Number(e.target.value) })}
          className={`${inputClass} w-32 py-2`}
        />
      </Row>
      <Row title={t("updateRollout")} hint={t("updateRolloutHint", { max: ROLLOUT_MAX_DAYS })}>
        <input
          type="number"
          min={0}
          max={ROLLOUT_MAX_DAYS}
          aria-label={t("updateRolloutDays")}
          value={s.updateRolloutDays}
          onChange={(e) => set({ updateRolloutDays: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      {data.release && (
        <Row
          title={t("releaseToEveryone", { version: data.release })}
          hint={
            data.settings.updateReleasedToAll === data.release || data.settings.updateRolloutDays === 0
              ? t("reachingEveryCopy")
              : t("releaseToEveryoneHint")
          }
        >
          {manage && data.settings.updateReleasedToAll !== data.release && data.settings.updateRolloutDays !== 0 && (
            <Button
              busy={releaseAction.busy}
              onClick={() =>
                void releaseAction.run(async () => {
                  await api("/api/admin/settings", { method: "PATCH", body: { updateReleasedToAll: data.release } });
                  await reload();
                })
              }
            >
              {t("releaseNow")}
            </Button>
          )}
          {releaseAction.notice}
        </Row>
      )}
      <Row title={t("announcement")} hint={t("aShortMessageShown")} stack>
        <textarea
          value={s.announcement}
          onChange={(e) => set({ announcement: e.target.value })}
          maxLength={500}
          rows={3}
          aria-label={t("announcement")}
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
          {t("saveSettings")}
        </Button>
        {dirty && (
          <Button variant="ghost" onClick={() => setDraft(null)}>
            {t("discard")}
          </Button>
        )}
        <div className="min-w-0 flex-1">{a.notice}</div>
      </div>
      )}
    </fieldset>
  );
}
