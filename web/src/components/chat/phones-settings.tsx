"use client";

import { useTranslations } from "next-intl";
import { useEffect, useReducer, useState } from "react";
import { encode } from "uqr";

import { CopyButton } from "@/components/ui/copy-button";
import { Modal } from "@/components/ui/modal";
import { desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { dialogOpen, idle, transition, type PairEffect, type PairEvent, type PairState } from "@/lib/pairing/pair-machine";
import { ACCESS_LEVELS, ACCOUNT_TRUSTS, type Access, type AccountTrust } from "@/lib/pairing/pairing";

import { Row, Switch, input, secondaryBtn } from "./settings-controls";

/** A pairing as the main process shows it (no key). */
interface ShownPhone {
  id: string;
  name: string;
  relay: string;
  createdAt: number;
  access: Access;
  /** The phone turned notifications on (docs/product/phone.md#notifications). */
  notifications?: boolean;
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
    <select value={value} onChange={(e) => onChange(e.target.value as Access)} aria-label={label} className={`${input} w-auto max-md:min-h-11`}>
      {ACCESS_LEVELS.map((a) => (
        <option key={a} value={a}>
          {access.labels[a]}
        </option>
      ))}
    </select>
  );
}

type Machine = { state: PairState; effects: PairEffect[] };
const reduce = (m: Machine, ev: PairEvent): Machine => {
  const r = transition(m.state, ev);
  return r.state === m.state ? m : r;
};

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
  const [m, dispatch] = useReducer(reduce, { state: idle, effects: [] });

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
    const offPaired = onDesktopEvent("phone:paired", (p) => {
      const x = p as { name?: string; error?: string };
      dispatch(x.error ? { type: "paired-failed", error: x.error } : { type: "paired", name: x.name ?? "Phone" });
    });
    return () => {
      offChanged();
      offPaired();
    };
  }, []);

  useEffect(() => {
    for (const e of m.effects) {
      if (e.type === "cancel") void desktopCall("phone:cancel").catch(() => {});
      if (e.type === "ask")
        void desktopCall<{ link: string; expiresAt: number }>("phone:pair", { relay, access }).then(
          (v) => dispatch({ type: "link", attempt: e.attempt, link: v.link, expiresAt: v.expiresAt }),
          (err: unknown) => dispatch({ type: "failed", attempt: e.attempt, error: err instanceof Error ? err.message : String(err) }),
        );
    }
    // Only new effects: `relay` and `access` are read as they were when the user pressed Pair.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.effects]);

  const s = m.state;
  useEffect(() => {
    if (s.status !== "showing") return;
    const t = setTimeout(() => dispatch({ type: "expired", attempt: s.attempt }), Math.max(0, s.expiresAt - Date.now()));
    return () => clearTimeout(t);
  }, [s]);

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
          onClick={() => dispatch({ type: "start" })}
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
            className={`${input} w-auto max-md:min-h-11`}
          >
            {ACCOUNT_TRUSTS.map((x) => (
              <option key={x} value={x}>
                {trustLabels[x]}
              </option>
            ))}
          </select>
        </Row>
      )}
      {phones.map((p) => (
        <Row key={p.id} title={p.name} hint={tr("throughPaired", { hostOf: hostOf(p.relay), when: new Date(p.createdAt), notifications: p.notifications ? "on" : "off" })}>
          <div className="flex flex-wrap items-center gap-3">
            <AccessPicker value={p.access} onChange={(a) => change(p.id, { access: a })} label={tr("whatMayDo", { name: p.name })} />
            <button type="button" onClick={() => remove(p.id)} className={secondaryBtn}>
              {tr("remove")}
            </button>
          </div>
        </Row>
      ))}
      <Modal open={dialogOpen(s)} onClose={() => dispatch({ type: "close" })} title={tr("pairADevice")} className="w-[min(26rem,calc(100vw-2rem))]">
        {s.status === "starting" && <p className="text-sm text-muted">{tr("connectingToTheRelay")}</p>}
        {s.status === "showing" && (
          <div className="flex flex-col items-center gap-4">
            <p className="text-sm leading-6 text-muted">{tr("scanThisWithYour")}</p>
            <QrCode text={s.link} />
            <CopyButton text={s.link} label={tr("copyLink")} showText />
          </div>
        )}
        {s.status === "paired" && <p className="text-sm leading-6">{tr("pairedWithItShows", { name: s.name })}</p>}
        {s.status === "failed" && <p className="text-sm leading-6 text-red-600 dark:text-red-400">{s.error}</p>}
      </Modal>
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

/** The link as a QR code, drawn black on white whatever the theme, so phone cameras read it. */
function QrCode({ text }: { text: string }) {
  const t = useTranslations("settings.phones");
  const { data, size } = encode(text, { ecc: "M", border: 2 });
  let d = "";
  data.forEach((row, y) => row.forEach((on, x) => on && (d += `M${x},${y}h1v1h-1z`)));
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="h-56 w-56 rounded-lg" role="img" aria-label={t("pairingCode")} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
