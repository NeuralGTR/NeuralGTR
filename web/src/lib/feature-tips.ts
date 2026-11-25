/**
 * First-run feature tips (docs/product/web.md#tips): one small hint at a time, next to the control it is
 * about, shown when that feature first becomes relevant rather than as a tour on load. Seen tips
 * never come back; "Skip tips" (or Settings -> General -> Show tips) turns them all off.
 *
 * This file is the pure part: which tip (if any) to show now. The hook (hooks/use-feature-tips.ts)
 * gathers the context from the page and the component (components/chat/feature-tip.tsx) draws it.
 * Each tip points at the element marked `data-tip="<id>"`.
 */

export const TIP_IDS = [
  "attach",
  "think",
  "model",
  "search",
  "memory",
  "mic",
  "canvas",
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
  /** One short sentence. */
  text: (ctx: TipContext) => string;
  /** When the feature is relevant. */
  when: (ctx: TipContext) => boolean;
}

/** In priority order: the first eligible, unseen tip is the one shown. */
export const TIPS: readonly Tip[] = [
  {
    id: "attach",
    text: (c) =>
      c.vision
        ? "Add images, files, a zip or a folder here, or turn on Search, Research and Think."
        : "Add files, a zip or a folder here, or turn on Search, Research and Think.",
    when: (c) => c.composerFocused,
  },
  { id: "think", text: () => "Think is on, so GTR works hard questions through first; tap it to turn it off.", when: (c) => c.replies >= 1 },
  { id: "model", text: () => "Switch models here, any time, even in the middle of a chat.", when: (c) => c.replies >= 1 },
  { id: "search", text: () => "Search is on, so GTR checks the web and cites its sources; tap it to turn it off.", when: (c) => c.replies >= 2 },
  // Its control is the "Memory updated" note, so it shows the first time GTR remembers something.
  { id: "memory", text: () => "GTR just remembered something: see and edit what it keeps in Settings → Memory.", when: () => true },
  { id: "mic", text: () => "Tap the mic to talk instead of typing.", when: (c) => c.replies >= 2 },
  { id: "canvas", text: () => "Canvas opens a side document that you and GTR edit together.", when: (c) => c.replies >= 3 || c.chats >= 2 },
  { id: "share", text: () => "Share a read-only link, or invite people to chat with you and GTR.", when: (c) => c.replies >= 2 },
  { id: "projects", text: () => "Projects keep related chats together, with shared instructions and files.", when: (c) => c.chats >= 2 },
  { id: "settings", text: () => "Memory, voice, search and more live in Settings.", when: (c) => c.chats >= 3 },
];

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
