"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { TrashIcon } from "@/components/ui/icons";
import { desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import type { ModelsTrust } from "@/lib/pairing/pairing";
import type { ShownPhone } from "@/lib/pairing/shown";

import { AnywhereGuests } from "./anywhere-guests";
import { usePairDialog } from "./pair-dialog";
import { input, Row, secondaryBtn, Switch } from "./settings-controls";

/** As the main process keeps them (desktop/src/code/local-anywhere.ts). */
interface Sharing {
  on: boolean;
  awake: boolean;
  trust: ModelsTrust;
}

/**
 * Settings → Models → On this computer → Local Anywhere, in NeuralGTR Desktop (docs/product/local-anywhere.md): lets
 * the person's other browsers chat with this computer's models. Off until turned on; the main process keeps and
 * enforces every setting here.
 */
export function AnywhereSettings({ hasModels }: { hasModels: boolean }) {
  const t = useTranslations("anywhere.share");
  const [sharing, setSharing] = useState<Sharing | null>(null);
  const [phones, setPhones] = useState<ShownPhone[]>([]);
  const [relay, setRelay] = useState("");
  const [account, setAccount] = useState(false);
  const [keychain, setKeychain] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pair = usePairDialog({ relay, use: "models" }, { title: t("connect"), scan: t("scan"), paired: (name) => t("paired", { name }) });
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  useEffect(() => {
    void Promise.all([desktopCall<Sharing>("anywhere:get"), desktopCall<{ phones: ShownPhone[]; relay: string; keychain: boolean; listed: boolean; account: string | null }>("phone:list")]).then(([s, v]) => {
      setSharing(s);
      setPhones(v.phones);
      // Signed in: the site the other devices are most likely signed in to as well.
      setRelay((r) => r || (v.account ?? v.relay));
      setKeychain(v.keychain);
      setAccount(v.listed && !!v.account);
    }, fail);
    // Read again on a change rather than taken from the event: the list carries guests' counts for today.
    return onDesktopEvent("phone:changed", () => void desktopCall<{ phones: ShownPhone[] }>("phone:list").then((v) => setPhones(v.phones), fail));
  }, []);

  if (!sharing) return error ? <p className="text-sm text-danger">{error}</p> : null;
  const set = (change: Partial<Sharing>) => {
    setError(null);
    void desktopCall<Sharing>("anywhere:set", change).then(setSharing, fail);
  };
  const devices = phones.filter((p) => p.use === "models" && !p.guest);
  const guests = phones.filter((p) => p.use === "models" && p.guest);
  return (
    <section className="rounded-2xl border border-border bg-background px-4 sm:px-5">
      <Row title={t("title")} hint={t("hint")}>
        <Switch checked={sharing.on} onChange={(on) => set({ on })} label={t("title")} />
      </Row>
      {sharing.on && (
        <>
          <Row title={t("relay")} hint={t("relayHint")} stack>
            <input value={relay} onChange={(e) => setRelay(e.target.value)} aria-label={t("relay")} className={input} inputMode="url" autoComplete="off" />
            <button type="button" disabled={!relay.trim() || !keychain} onClick={pair.start} className={`${secondaryBtn} self-start disabled:opacity-50`}>
              {t("connect")}
            </button>
            {!hasModels && <p className="text-xs text-muted">{t("noModels")}</p>}
            {!keychain && <p className="text-xs text-muted">{t("keychain")}</p>}
          </Row>
          {devices.length > 0 && (
            <Row title={t("devices")} stack>
              <ul className="flex flex-col divide-y divide-border">
                {devices.map((p) => (
                  <li key={p.id} className="flex min-h-11 items-center gap-3">
                    <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
                    <span className="shrink-0 text-xs text-muted">{t("since", { when: new Date(p.createdAt) })}</span>
                    <button
                      type="button"
                      onClick={() => void desktopCall("phone:remove", { id: p.id }).catch(fail)}
                      aria-label={t("remove", { name: p.name })}
                      title={t("remove", { name: p.name })}
                      className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-danger"
                    >
                      <TrashIcon size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            </Row>
          )}
          <AnywhereGuests guests={guests} relay={relay.trim()} ready={!!relay.trim() && keychain && hasModels} onError={fail} />
          <Row title={t("trust")} hint={t("trustHint", { account: account ? "on" : "none" })}>
            {account && (
              <select value={sharing.trust} onChange={(e) => set({ trust: e.target.value as ModelsTrust })} aria-label={t("trust")} className={`${input} w-auto`}>
                <option value="ask">{t("trustAsk")}</option>
                <option value="allow">{t("trustAllow")}</option>
              </select>
            )}
          </Row>
          <Row title={t("awake")} hint={t("awakeHint")}>
            <Switch checked={sharing.awake} onChange={(awake) => set({ awake })} label={t("awake")} />
          </Row>
        </>
      )}
      {error && <p className="pb-4 text-sm text-danger">{error}</p>}
      {pair.dialog}
    </section>
  );
}
