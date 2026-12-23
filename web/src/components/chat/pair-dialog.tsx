"use client";

import { useTranslations } from "next-intl";
import { useEffect, useReducer, type ReactNode } from "react";
import { encode } from "uqr";

import { CopyButton } from "@/components/ui/copy-button";
import { Modal } from "@/components/ui/modal";
import { desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { dialogOpen, idle, transition, type PairEffect, type PairEvent, type PairState } from "@/lib/pairing/pair-machine";

type Machine = { state: PairState; effects: PairEffect[] };
const reduce = (m: Machine, ev: PairEvent): Machine => {
  const r = transition(m.state, ev);
  return r.state === m.state ? m : r;
};

/**
 * The desktop app's dialog with a pairing link as a QR code (lib/pairing/pair-machine.ts), for Code's phones and for
 * Local Anywhere: `ask` is the `phone:pair` call's argument, read when it starts.
 */
export function usePairDialog(ask: Record<string, unknown>, words: { title: string; scan: string; paired: (name: string) => string }): { start: () => void; dialog: ReactNode } {
  const tr = useTranslations("settings.phones");
  const [m, dispatch] = useReducer(reduce, { state: idle, effects: [] });

  useEffect(
    () =>
      onDesktopEvent("phone:paired", (p) => {
        const x = p as { name?: string; error?: string };
        dispatch(x.error ? { type: "paired-failed", error: x.error } : { type: "paired", name: x.name ?? "Phone" });
      }),
    [],
  );

  useEffect(() => {
    for (const e of m.effects) {
      if (e.type === "cancel") void desktopCall("phone:cancel").catch(() => {});
      if (e.type === "ask")
        void desktopCall<{ link: string; expiresAt: number }>("phone:pair", ask).then(
          (v) => dispatch({ type: "link", attempt: e.attempt, link: v.link, expiresAt: v.expiresAt }),
          (err: unknown) => dispatch({ type: "failed", attempt: e.attempt, error: err instanceof Error ? err.message : String(err) }),
        );
    }
    // Only new effects: `ask` is read as it was when the user pressed the button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.effects]);

  const s = m.state;
  useEffect(() => {
    if (s.status !== "showing") return;
    const t = setTimeout(() => dispatch({ type: "expired", attempt: s.attempt }), Math.max(0, s.expiresAt - Date.now()));
    return () => clearTimeout(t);
  }, [s]);

  return {
    start: () => dispatch({ type: "start" }),
    dialog: (
      <Modal open={dialogOpen(s)} onClose={() => dispatch({ type: "close" })} title={words.title} className="w-[min(26rem,calc(100vw-2rem))]">
        <div className="overflow-y-auto px-6 pt-2 pb-6">
          {s.status === "starting" && <p className="text-sm text-muted">{tr("connectingToTheRelay")}</p>}
          {s.status === "showing" && (
            <div className="flex flex-col items-center gap-4">
              <p className="text-sm leading-6 text-muted">{words.scan}</p>
              <QrCode text={s.link} />
              <CopyButton text={s.link} label={tr("copyLink")} showText />
            </div>
          )}
          {s.status === "paired" && <p className="text-sm leading-6">{words.paired(s.name)}</p>}
          {s.status === "failed" && <p className="text-sm leading-6 text-red-600 dark:text-red-400">{s.error ?? tr("expired")}</p>}
        </div>
      </Modal>
    ),
  };
}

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
