"use client";

import { useEffect, useReducer, useState } from "react";
import { encode } from "uqr";

import { CopyButton } from "@/components/ui/copy-button";
import { Modal } from "@/components/ui/modal";
import { desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { dialogOpen, idle, transition, type PairEffect, type PairEvent, type PairState } from "@/lib/pairing/pair-machine";
import type { Access } from "@/lib/pairing/pairing";

import { Row, input, secondaryBtn } from "./settings-controls";

/** A pairing as the main process shows it (no key). */
interface ShownPhone {
  id: string;
  name: string;
  relay: string;
  createdAt: number;
  access: Access;
}

const ACCESS_LABELS: Record<Access, string> = { watch: "Watch only", steer: "Answer and steer", full: "Full control" };
const ACCESS_HINTS: Record<Access, string> = {
  watch: "Sees sessions and running turns.",
  steer: "Also answers the agent's questions, steers and stops turns started here.",
  full: "Works in Code from the browser as if at this computer: starts sessions in projects added here, with their own permission settings. It can't add projects, use the terminal or turn on computer access.",
};

/** The access levels a device can get on this build (full while remote control is behind its flag). */
function AccessPicker({ value, onChange, full, label }: { value: Access; onChange: (a: Access) => void; full: boolean; label: string }) {
  const levels: Access[] = full ? ["watch", "steer", "full"] : ["watch", "steer"];
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as Access)} aria-label={label} className={`${input} w-auto max-md:min-h-11`}>
      {levels.map((a) => (
        <option key={a} value={a}>
          {ACCESS_LABELS[a]}
        </option>
      ))}
      {!levels.includes(value) && <option value={value}>{ACCESS_LABELS[value]}</option>}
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
  const [phones, setPhones] = useState<ShownPhone[]>([]);
  const [relay, setRelay] = useState("");
  const [access, setAccess] = useState<Access>("steer");
  const [full, setFull] = useState(false);
  const [keychain, setKeychain] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [m, dispatch] = useReducer(reduce, { state: idle, effects: [] });

  useEffect(() => {
    void desktopCall<{ phones: ShownPhone[]; relay: string; keychain: boolean; full?: boolean }>("phone:list").then(
      (v) => {
        setPhones(v.phones);
        setRelay((r) => r || v.relay);
        setKeychain(v.keychain);
        setFull(v.full === true);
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
  const remove = (id: string) => void desktopCall("phone:remove", { id }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));

  return (
    <>
      <Row
        title="Phones and browsers"
        hint="Follow Code from your phone or another computer's browser: see sessions live, answer the agent's questions, steer and stop turns, or work in it fully. You choose what each device may do. It goes through a relay you choose, encrypted end to end: the relay passes messages along but can't read them."
        stack
      >
        {!keychain && (
          <p className="text-sm text-muted">Pairing needs the system keychain to keep the phone&apos;s key, and it isn&apos;t available on this computer.</p>
        )}
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-muted">Relay address</span>
          <input
            value={relay}
            onChange={(e) => setRelay(e.target.value)}
            placeholder="https://your-neuralgtr-server"
            aria-label="Relay address"
            className={input}
            inputMode="url"
            autoComplete="off"
          />
        </label>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-4">
            <span className="text-sm">What the new device may do</span>
            <AccessPicker value={access} onChange={setAccess} full={full} label="What the new device may do" />
          </div>
          <p className="text-xs leading-5 text-muted">{ACCESS_HINTS[access]}</p>
        </div>
        <button
          type="button"
          disabled={!relay.trim() || !keychain}
          onClick={() => dispatch({ type: "start" })}
          className={`${secondaryBtn} self-start disabled:opacity-50`}
        >
          Pair a device
        </button>
        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      </Row>
      {phones.map((p) => (
        <Row key={p.id} title={p.name} hint={`Through ${hostOf(p.relay)} · paired ${new Date(p.createdAt).toLocaleDateString()}`}>
          <div className="flex flex-wrap items-center gap-3">
            <AccessPicker value={p.access} onChange={(a) => change(p.id, { access: a })} full={full} label={`What ${p.name} may do`} />
            <button type="button" onClick={() => remove(p.id)} className={secondaryBtn}>
              Remove
            </button>
          </div>
        </Row>
      ))}
      <Modal open={dialogOpen(s)} onClose={() => dispatch({ type: "close" })} title="Pair a device" className="w-[min(26rem,calc(100vw-2rem))]">
        {s.status === "starting" && <p className="text-sm text-muted">Connecting to the relay…</p>}
        {s.status === "showing" && (
          <div className="flex flex-col items-center gap-4">
            <p className="text-sm leading-6 text-muted">Scan this with your phone&apos;s camera, or open the link in the other computer&apos;s browser. The code works once, for 10 minutes.</p>
            <QrCode text={s.link} />
            <CopyButton text={s.link} label="Copy link" showText />
          </div>
        )}
        {s.status === "paired" && <p className="text-sm leading-6">Paired with {s.name}. It shows in the list; you can remove it there at any time.</p>}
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
  const { data, size } = encode(text, { ecc: "M", border: 2 });
  let d = "";
  data.forEach((row, y) => row.forEach((on, x) => on && (d += `M${x},${y}h1v1h-1z`)));
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="h-56 w-56 rounded-lg" role="img" aria-label="Pairing code" shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
