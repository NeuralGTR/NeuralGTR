/**
 * The first start, its tips and the ways to donate, for the native app (commands.ts; docs/product/desktop.md#first-run, docs/product/web.md#tips).
 * The window says which controls are on screen; which tip is due, and when, is decided here as on the page.
 */

import type { useFirstRun, useWelcome } from "@/hooks/use-first-run";
import { DONATE_ADDRESSES, DONATE_BINANCE, DONATE_NETWORK } from "@/lib/donate";
import type { FirstRun } from "@/lib/models/local-models";
import { markSeen, normalizeSeen, pickTip, TIP_IDS, tipText, type TipContext, type TipId } from "@/lib/feature-tips";

import type { Command } from "./commands";
import { bool, list, oneOf } from "./fields";
import type { DonateView, WelcomeView } from "./protocol";

/** The welcome, and setting up a model from it. */
export type First = ReturnType<typeof useWelcome> & ReturnType<typeof useFirstRun>;

const shown = (pick: FirstRun) => ({ kind: pick.kind, name: pick.name, ...(pick.kind === "get" ? { size: pick.size } : {}) });

export function welcomeView({ open, pick, missing, run }: First): WelcomeView | null {
  if (!open) return null;
  return { pick: pick && shown(pick), missing, working: run.status === "working", error: run.status === "failed" ? run.error : null };
}

/** The tips of this start of the app. */
const visit = { shown: 0, lastClosedAt: null as number | null };

export const firstCommands: Record<string, Command> = {
  /** A model on this computer, in one click: started, how it goes comes as `welcome`, which closes once one runs. */
  "welcome.local": (_a, { first }) => {
    const { setUp, close } = first();
    void setUp().then((runs) => runs && close());
  },
  "welcome.close": (_a, { first }) => first().close(),

  /** The tip to show now, for the controls on screen; null when none is due. */
  "tip.next": (a, { now }) => {
    const { chat } = now();
    const { settings } = chat;
    const ctx: TipContext = {
      composerFocused: bool(a.typing, "typing"),
      replies: chat.active?.messages.filter((m) => m.role === "assistant" && m.content).length ?? 0,
      chats: chat.conversations.filter((c) => c.messages.length > 0).length,
      vision: !!chat.models.find((m) => m.id === settings.model)?.vision,
      streaming: chat.isStreaming,
      available: new Set(list(a.available, "available", TIP_IDS.length).map((id): TipId => oneOf(id, TIP_IDS, "available"))),
    };
    const tip = pickTip(settings.tips !== false, normalizeSeen(settings.tipsSeen), ctx, { ...visit, now: Date.now() });
    if (!tip) return null;
    visit.shown++;
    return { id: tip.id, text: tipText(tip.id, ctx) };
  },
  /** Closed, or its control was used: it never comes back. */
  "tip.seen": (a, { now }) => {
    const id = oneOf(a.id, TIP_IDS, "id");
    visit.lastClosedAt = Date.now();
    now().chat.setSettings((s) => ({ ...s, tipsSeen: markSeen(normalizeSeen(s.tipsSeen), id) }));
  },
  /** What the Donate dialog shows. */
  donate: (): DonateView => ({ network: DONATE_NETWORK, coins: DONATE_ADDRESSES, binance: DONATE_BINANCE }),
  "tip.skip": (_a, { now }) => now().chat.setSettings((s) => ({ ...s, tips: false })),
};
