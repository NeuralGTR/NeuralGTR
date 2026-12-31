/**
 * First-run feature tips (docs/product/web.md#tips): one small hint at a time, next to the control it is
 * about, shown when that feature first becomes relevant rather than as a tour on load. Seen tips
 * never come back; "Skip tips" (or Settings -> General -> Show tips) turns them all off.
 *
 * This file is the pure part: which tip (if any) to show now. The hook (hooks/use-feature-tips.ts)
 * gathers the context from the page and the component (components/chat/feature-tips.tsx) draws it.
 * Each tip points at the element marked `data-tip="<id>"`.
 */
import { translator } from "@/lib/i18n/core";

export const TIP_IDS = [
  "attach",
  "think",
  "model",
  "search",
  "memory",
  "mic",
  "share",
  "projects",
  "settings",
] as const;
export type TipId = (typeof TIP_IDS)[number];

/** What the page looks like right now, as far as tips care. */
export interface TipContext {
  /** The message box has had focus this visit. */
  composerFocused: boolean;
  /** Finished replies in the open chat. */
  replies: number;
  /** Saved chats with messages. */
  chats: number;
  /** The selected model reads images. */
  vision: boolean;
  /** A reply is being written: no new tip while the user reads it. */
  streaming: boolean;
  /** Tips whose control is on screen and reachable (not hidden, not behind a dialog). */
  available: ReadonlySet<TipId>;
}

export interface Tip {
  id: TipId;
  /** When the feature is relevant. */
  when: (ctx: TipContext) => boolean;
}

/** In priority order: the first eligible, unseen tip is the one shown. */
export const TIPS: readonly Tip[] = [
  {
    id: "attach",
    when: (c) => c.composerFocused,
  },
  { id: "think", when: (c) => c.replies >= 1 },
  { id: "model", when: (c) => c.replies >= 1 },
  { id: "search", when: (c) => c.replies >= 2 },
  // Its control is the "Memory updated" note, so it shows the first time GTR remembers something.
  { id: "memory", when: () => true },
  { id: "mic", when: (c) => c.replies >= 2 },
  { id: "share", when: (c) => c.replies >= 2 },
  { id: "projects", when: (c) => c.chats >= 2 },
  { id: "settings", when: (c) => c.chats >= 3 },
];

/** A tip's one short sentence. */
export function tipText(id: TipId, ctx: TipContext): string {
  const t = translator("chat");
  return t("featureTips.text", { id, vision: String(ctx.vision) });
}

/** Pacing, so tips feel like a game's hints and never like a tour. */
export const TIP_PACE = {
  /** Wait after the page settles (or a tip becomes relevant) before showing it. */
  delayMs: 1200,
  /** Quiet time after a tip is closed before the next one. */
  cooldownMs: 30_000,
  /** At most this many tips per visit (page load). */
  perVisit: 3,
} as const;

export interface TipPace {
  /** Tips shown so far this visit. */
  shown: number;
  /** When the last tip was closed (ms), if one was. */
  lastClosedAt: number | null;
  now: number;
}

/** The tip to show now, or null. */
export function pickTip(enabled: boolean, seen: readonly string[], ctx: TipContext, pace: TipPace): Tip | null {
  if (!enabled || ctx.streaming) return null;
  if (pace.shown >= TIP_PACE.perVisit) return null;
  if (pace.lastClosedAt !== null && pace.now - pace.lastClosedAt < TIP_PACE.cooldownMs) return null;
  const done = new Set(seen);
  return TIPS.find((t) => !done.has(t.id) && ctx.available.has(t.id) && t.when(ctx)) ?? null;
}

/** The seen list with `id` added once. */
export function markSeen(seen: readonly string[], id: TipId): string[] {
  return seen.includes(id) ? [...seen] : [...seen, id];
}

/** A seen list read from storage or another device: known ids only, once each. */
export function normalizeSeen(value: unknown): TipId[] {
  if (!Array.isArray(value)) return [];
  const known = new Set<string>(TIP_IDS);
  return [...new Set(value.filter((v): v is TipId => typeof v === "string" && known.has(v)))];
}
