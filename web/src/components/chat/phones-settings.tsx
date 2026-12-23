"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import type { GuestTerms } from "@/lib/pairing/guests";
import type { PairingUse } from "@/lib/pairing/channel";
import { ACCESS_LEVELS, ACCOUNT_TRUSTS, type Access, type AccountTrust } from "@/lib/pairing/pairing";

import { usePairDialog } from "./pair-dialog";
import { Row, Switch, input, secondaryBtn } from "./settings-controls";

/** A pairing as the main process shows it (no key). */
export interface ShownPhone {
  id: string;
  name: string;
  relay: string;
  createdAt: number;
  access: Access;
  /** The phone turned notifications on (docs/product/phone.md#notifications). */
  notifications?: boolean;
  /** For Code (this section), or for the local models (anywhere-settings.tsx). */
  use?: PairingUse;
  /** Another person let in by an invite, with the terms set for them (anywhere-guests.tsx). */
  guest?: GuestTerms;
  /** A guest's requests today. */
  usedToday?: number;
}

function useAccessText() {
  const t = useTranslations("settings.phones.access");
  const labels: Record<Access, string> = { watch: t("watch"), steer: t("steer"), full: t("full") };
  const hints: Record<Access, string> = { watch: t("watchHint"), steer: t("steerHint"), full: t("fullHint") };
  return { labels, hints };
}

function AccessPicker({ value, onChange, label }: { value: Access; onChange: (a: Access) => void; label: string }) {
  const access = useAccessText();
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as Access)} aria-label={label} className={`${input} w-auto! max-md:min-h-11`}>
      {ACCESS_LEVELS.map((a) => (
        <option key={a} value={a}>
          {access.labels[a]}
        </option>
      ))}
    </select>
  );
}

/**
 * Settings → Code → Phones (docs/product/phone.md): pair a phone through a relay to follow Code from it, and the
 * phones paired now. The keys stay in the desktop app (encrypted with the system keychain); this page sees names only.
 */
export function PhonesSettings() {
  const tr = useTranslations("settings.phones");
  const accessText = useAccessText();
  const [phones, setPhones] = useState<ShownPhone[]>([]);
  const [relay, setRelay] = useState("");
  const [access, setAccess] = useState<Access>("steer");
  const [keychain, setKeychain] = useState(true);
  /** Listed in the account the app is signed in to (`account`, null when signed out): Code -> Your computers. */
  const [listed, setListed] = useState(false);
  const [account, setAccount] = useState<string | null>(null);
  /** What a browser signed in to the account gets without asking (docs/product/remote.md#asking-once). */
  const [trust, setTrust] = useState<AccountTrust>("ask");
  const [error, setError] = useState<string | null>(null);
  const pair = usePairDialog({ relay, access }, { title: tr("pairADevice"), scan: tr("scanThisWithYour"), paired: (name) => tr("pairedWithItShows", { name }) });

  useEffect(() => {
    void desktopCall<{ phones: ShownPhone[]; relay: string; keychain: boolean; listed: boolean; trust?: AccountTrust; account: string | null }>("phone:list").then(
      (v) => {
        setPhones(v.phones);
        setRelay((r) => r || v.relay);
        setKeychain(v.keychain);
        setListed(v.listed);
        setTrust(v.trust ?? "ask");
        setAccount(v.account);
      },
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
    const offChanged = onDesktopEvent("phone:changed", (list) => Array.isArray(list) && setPhones(list as ShownPhone[]));
    return offChanged;
  }, []);

  const change = (id: string, set: { access?: Access; name?: string }) =>
    void desktopCall("phone:set", { id, ...set }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  const list = (on: boolean) => {
    setListed(on);
    void desktopCall("phone:set-listed", { on }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  const changeTrust = (next: AccountTrust) => {
    setTrust(next);
    void desktopCall("phone:set-trust", { trust: next }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  const trustLabels: Record<AccountTrust, string> = { ask: tr("trust.ask"), full: tr("trust.full"), steer: tr("trust.steer"), watch: tr("trust.watch") };
  const remove = (id: string) => void desktopCall("phone:remove", { id }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));

  return (
    <>
      <Row
        title={tr("phonesAndBrowsers")}
        hint={tr("followCodeFromYour")}
        stack
      >
        {!keychain && (
          <p className="text-sm text-muted">{tr("pairingNeedsTheSystem")}</p>
        )}
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-muted">{tr("relayAddress")}</span>
          <input
            value={relay}
            onChange={(e) => setRelay(e.target.value)}
            placeholder={tr("httpsYourNeuralgtrServer")}
            aria-label={tr("relayAddress")}
            className={input}
            inputMode="url"
            autoComplete="off"
          />
        </label>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-4">
            <span className="text-sm">{tr("whatTheNewDevice")}</span>
            <AccessPicker value={access} onChange={setAccess} label={tr("whatTheNewDevice")} />
          </div>
          <p className="text-xs leading-5 text-muted">{accessText.hints[access]}</p>
        </div>
        <button
          type="button"
          disabled={!relay.trim() || !keychain}
          onClick={pair.start}
          className={`${secondaryBtn} self-start disabled:opacity-50`}
        >
          {tr("pairADevice")}
        </button>
        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      </Row>
      <Row
        title={tr("connectThroughYourAccount")}
        hint={
          account
            ? tr("listThisComputerUnder", { hostOf: hostOf(account) })
            : tr("signInToYour")
        }
      >
        <Switch checked={listed && !!account} onChange={list} label={tr("connectThroughYourAccount")} />
      </Row>
      {listed && !!account && (
        <Row title={tr("browsersInYourAccount")} hint={tr("browsersInYourAccountHint")}>
          <select
            value={trust}
            onChange={(e) => changeTrust(e.target.value as AccountTrust)}
            aria-label={tr("browsersInYourAccount")}
            className={`${input} w-auto! max-md:min-h-11`}
          >
            {ACCOUNT_TRUSTS.map((x) => (
              <option key={x} value={x}>
                {trustLabels[x]}
              </option>
            ))}
          </select>
        </Row>
      )}
      {phones.filter((p) => p.use !== "models").map((p) => (
        <Row key={p.id} title={p.name} hint={tr("throughPaired", { hostOf: hostOf(p.relay), when: new Date(p.createdAt), notifications: p.notifications ? "on" : "off" })}>
          <div className="flex flex-wrap items-center gap-3">
            <AccessPicker value={p.access} onChange={(a) => change(p.id, { access: a })} label={tr("whatMayDo", { name: p.name })} />
            <button type="button" onClick={() => remove(p.id)} className={secondaryBtn}>
              {tr("remove")}
            </button>
          </div>
        </Row>
      ))}
      {pair.dialog}
    </>
  );
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
