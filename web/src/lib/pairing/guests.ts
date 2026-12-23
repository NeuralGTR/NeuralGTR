/**
 * Guests on Local Anywhere (docs/product/local-anywhere.md#sharing-with-other-people): people other than the computer's
 * owner who were sent an invite link, so they chat with its local models from their own NeuralGTR. A guest's pairing is
 * a models pairing with terms the owner set: a name, how many requests a day, and until when. The computer's agent host
 * enforces them (lib/agent/node/anywhere.ts); the main process keeps them with the pairing. Pure, so both sides and the
 * tests use one set of rules.
 */

/** What the owner set for one guest. */
export interface GuestTerms {
  /** The person, as the owner named them (shown in the owner's list). */
  label: string;
  /** Model requests a day (a reply, a tool round, a chat title); 0 means no limit. */
  perDay: number;
  /** When the invite stops working (ms since the epoch); absent means until it is removed. */
  until?: number;
}

/** What a guest's device is told about its own terms, in the computer's offer. */
export interface GuestOffer {
  perDay: number;
  /** Requests left today, when there is a limit. */
  left?: number;
  until?: number;
}

/** An invite link stays open this long for the guest to open it (the computer must stay on and the app open). */
export const GUEST_INVITE_TTL_MS = 24 * 60 * 60_000;
/** People one computer shares its models with, on top of the owner's own devices. */
export const MAX_GUESTS = 20;
export const DEFAULT_PER_DAY = 200;
/** How long an invite may let someone in, in days; 0 is until the owner removes them. */
export const GUEST_LENGTHS = [1, 7, 30, 0] as const;
const MAX_PER_DAY = 100_000;
/** The furthest end date an invite may have, from now. */
const MAX_DAYS = 366;

/** The owner's terms as the page or the stored file sent them, checked; null when they aren't terms. */
export function cleanGuestTerms(v: unknown, now = Date.now()): GuestTerms | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  if (!o) return null;
  const label = typeof o.label === "string" ? o.label.trim().slice(0, 60) : "";
  if (!label) return null;
  const perDay = typeof o.perDay === "number" && Number.isFinite(o.perDay) ? Math.min(MAX_PER_DAY, Math.max(0, Math.floor(o.perDay))) : DEFAULT_PER_DAY;
  const until = typeof o.until === "number" && Number.isFinite(o.until) && o.until > 0 ? Math.min(o.until, now + MAX_DAYS * 86_400_000) : undefined;
  return { label, perDay, ...(until ? { until } : {}) };
}

/** The local day a count belongs to: the computer's own calendar, as its owner sees it. */
export function dayOf(now: number): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** One guest's count for a day. */
export interface DayCount {
  day: string;
  n: number;
}

export const usedToday = (c: DayCount | undefined, now: number) => (c && c.day === dayOf(now) ? c.n : 0);

export const guestEnded = (t: Pick<GuestTerms, "until">, now: number) => t.until !== undefined && now >= t.until;

/**
 * Whether one more request is allowed: null when it is, else the HTTP status and the words the guest sees. An ended
 * invite comes first, so a guest isn't told to wait for tomorrow when there is no tomorrow.
 */
export function guestRefusal(t: GuestTerms, used: DayCount | undefined, now: number): { status: number; error: string } | null {
  if (guestEnded(t, now))
    return {
      status: 403,
      error: "Your access to this computer's models has ended. Ask its owner for a new invite.",
    };
  if (t.perDay > 0 && usedToday(used, now) >= t.perDay)
    return {
      status: 429,
      error: `You've used today's ${t.perDay} requests on this computer. They start again tomorrow.`,
    };
  return null;
}

/** The count after one more request. */
export const countOne = (c: DayCount | undefined, now: number): DayCount => ({
  day: dayOf(now),
  n: usedToday(c, now) + 1,
});

export function guestOffer(t: GuestTerms, used: DayCount | undefined, now: number): GuestOffer {
  return {
    perDay: t.perDay,
    ...(t.perDay > 0 ? { left: Math.max(0, t.perDay - usedToday(used, now)) } : {}),
    ...(t.until ? { until: t.until } : {}),
  };
}

/** A computer's offer to a guest, checked on the guest's side; null when there is none. */
export function parseGuestOffer(v: unknown): GuestOffer | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  if (!o || typeof o.perDay !== "number" || !Number.isFinite(o.perDay)) return null;
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : undefined);
  const left = num(o.left);
  const until = num(o.until);
  return {
    perDay: Math.max(0, Math.floor(o.perDay)),
    ...(left !== undefined ? { left } : {}),
    ...(until ? { until } : {}),
  };
}
