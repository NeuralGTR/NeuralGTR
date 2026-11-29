"use client";

import { useState } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { AlertIcon, HeartIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { DONATE_ADDRESSES, DONATE_BINANCE, DONATE_NETWORK } from "@/lib/donate";

interface DonateDialogProps {
  open: boolean;
  onClose: () => void;
}

const copyBtn = "shrink-0 rounded-full border border-border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-hover";

/** Donations in crypto (docs/product/web.md#donate): pick a coin, copy the address, or use Binance Pay. */
export function DonateDialog({ open, onClose }: DonateDialogProps) {
  const [coin, setCoin] = useState(DONATE_ADDRESSES[0].coin);
  const chosen = DONATE_ADDRESSES.find((a) => a.coin === coin) ?? DONATE_ADDRESSES[0];

  return (
    <Modal open={open} onClose={onClose} title="Support NeuralGTR" className="w-[min(30rem,calc(100vw-2rem))]">
      <div className="overflow-y-auto px-6 pt-1 pb-6">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-ink">
            <HeartIcon size={19} />
          </span>
          <p className="text-sm leading-6 text-muted">
            NeuralGTR is free, with no ads and no selling data. Donations keep the hosted models free for people whose computers are too small to run one.
            Thank you.
          </p>
        </div>

        <h3 className="label mt-6 mb-2 text-muted">Crypto</h3>
        <div role="tablist" aria-label="Coin" className="grid grid-cols-4 gap-1 rounded-full bg-surface p-1">
          {DONATE_ADDRESSES.map((a) => (
            <button
              key={a.coin}
              type="button"
              role="tab"
              aria-selected={a.coin === coin}
              onClick={() => setCoin(a.coin)}
              className="truncate rounded-full px-2 py-1.5 text-sm text-muted transition-colors hover:text-foreground aria-selected:bg-background aria-selected:font-medium aria-selected:text-foreground aria-selected:shadow-soft"
            >
              {a.coin}
            </button>
          ))}
        </div>
        <div role="tabpanel" className="mt-3 rounded-2xl border border-border p-4">
          <p className="text-sm font-medium">{chosen.token}</p>
          <p className="text-xs text-muted">Network: {DONATE_NETWORK}</p>
          <div className="mt-3 flex items-center gap-2 rounded-xl bg-surface py-2 pr-2 pl-3">
            <code className="min-w-0 flex-1 font-mono text-[13px] break-all">{chosen.address}</code>
            <CopyButton text={chosen.address} label="Copy" showText className={copyBtn} />
          </div>
          <p className="mt-3 flex gap-2 text-xs leading-5 text-muted">
            <AlertIcon size={14} className="mt-0.5 shrink-0" />
            <span>Send only on {DONATE_NETWORK}. Coins sent on another network (Bitcoin, Solana or Ethereum mainnet) can be lost.</span>
          </p>
        </div>

        <h3 className="label mt-6 mb-2 text-muted">Binance Pay</h3>
        <div className="divide-y divide-border rounded-2xl border border-border">
          {[
            { label: "Username", value: DONATE_BINANCE.username },
            { label: "Email", value: DONATE_BINANCE.email },
          ].map((r) => (
            <div key={r.label} className="flex items-center gap-3 px-4 py-3">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-xs text-muted">{r.label}</span>
                <span className="text-sm font-medium break-all">{r.value}</span>
              </span>
              <CopyButton text={r.value} label="Copy" showText className={copyBtn} />
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
