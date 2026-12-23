"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { TrashIcon } from "@/components/ui/icons";
import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { DEFAULT_PER_DAY, guestEnded } from "@/lib/pairing/guests";

import { usePairDialog } from "./pair-dialog";
import type { ShownPhone } from "./phones-settings";
import { input, Row, secondaryBtn } from "./settings-controls";

/** How long an invite lets someone in, in days; 0 is until the owner removes them. */
const LENGTHS = [1, 7, 30, 0] as const;

/**
 * Settings → Models → On this computer → Local Anywhere → People you share with, in NeuralGTR Desktop
 * (docs/product/local-anywhere.md#sharing-with-other-people): invite another person to this computer's local models,
 * with a daily limit and an end date, and see or change who is in. The main process and the agent host keep and
 * enforce the terms; this only asks.
 */
export function AnywhereGuests({ guests, relay, ready, onError }: { guests: ShownPhone[]; relay: string; ready: boolean; onError: (e: unknown) => void }) {
  const t = useTranslations("anywhere.guests");
  const [name, setName] = useState("");
  const [perDay, setPerDay] = useState(DEFAULT_PER_DAY);
  const [days, setDays] = useState<(typeof LENGTHS)[number]>(7);
  // The end date, fixed when the button is pressed; the dialog reads `ask` as it was then.
  const [until, setUntil] = useState<number | undefined>(undefined);
  // When the list was drawn, for which invites have ended.
  const [now] = useState(() => Date.now());
  const label = name.trim();
  const ask = { relay, use: "models", guest: { label, perDay, ...(until ? { until } : {}) } };
  const pair = usePairDialog(ask, {
    title: t("inviteTitle", { name: label }),
    scan: t("send", { name: label }),
    paired: (who) => t("joined", { name: who }),
  });

  return (
    <Row title={t("title")} hint={t("hint")} stack>
      {guests.length > 0 ? (
        <ul className="flex flex-col divide-y divide-border">
          {guests.map((p) => {
            const g = p.guest!;
            const ended = guestEnded(g, now);
            return (
              <li key={p.id} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="truncate text-sm">{p.name}</p>
                  <p className={`text-xs ${ended ? "text-danger" : "text-muted"}`}>
                    {g.perDay
                      ? t("usedOf", {
                          used: p.usedToday ?? 0,
                          perDay: g.perDay,
                        })
                      : t("usedAny", { used: p.usedToday ?? 0 })}
                    {g.until ? ` · ${ended ? t("ended", { when: new Date(g.until) }) : t("until", { when: new Date(g.until) })}` : ""}
                  </p>
                </div>
                <input
                  type="number"
                  min={0}
                  defaultValue={g.perDay}
                  aria-label={t("limitLabel", { name: p.name })}
                  title={t("limitLabel", { name: p.name })}
                  onBlur={(e) => {
                    const next = Math.max(0, Math.floor(Number(e.target.value) || 0));
                    if (next !== g.perDay)
                      void desktopCall("phone:set", {
                        id: p.id,
                        guest: { perDay: next },
                      }).catch(onError);
                  }}
                  className={`${input} w-24!`}
                />
                <button
                  type="button"
                  onClick={() => window.confirm(t("confirmRemove", { name: p.name })) && void desktopCall("phone:remove", { id: p.id }).catch(onError)}
                  aria-label={t("remove", { name: p.name })}
                  title={t("remove", { name: p.name })}
                  className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-danger sm:size-9"
                >
                  <TrashIcon size={15} />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-xs text-muted">{t("none")}</p>
      )}
      <form
        className="flex flex-col gap-2 rounded-xl bg-surface p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!label || !ready) return;
          setUntil(days ? Date.now() + days * 86_400_000 : undefined);
          pair.start();
        }}
      >
        <label className="flex flex-col gap-1 text-xs text-muted">
          {t("name")}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            placeholder={t("namePlaceholder")}
            autoComplete="off"
            className={input}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <label className="flex min-w-32 flex-1 flex-col gap-1 text-xs text-muted">
            {t("perDay")}
            <input type="number" min={0} value={perDay} onChange={(e) => setPerDay(Math.max(0, Math.floor(Number(e.target.value) || 0)))} className={input} />
          </label>
          <label className="flex min-w-32 flex-1 flex-col gap-1 text-xs text-muted">
            {t("length")}
            <select value={days} onChange={(e) => setDays(Number(e.target.value) as (typeof LENGTHS)[number])} className={input}>
              {LENGTHS.map((d) => (
                <option key={d} value={d}>
                  {t("lengthOption", { days: d })}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="text-xs leading-5 text-muted">{t("perDayHint")}</p>
        <button type="submit" disabled={!label || !ready} className={`${secondaryBtn} self-start bg-background disabled:opacity-50`}>
          {t("invite")}
        </button>
      </form>
      {pair.dialog}
    </Row>
  );
}
