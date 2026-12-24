import { errorText } from "@/lib/chat/api-errors";
import { formatter, translator } from "@/lib/i18n/core";

/** An error from our routes, with its HTTP status. */
export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** JSON calls to our account and admin routes; a non-2xx answer throws an ApiError with its message. */
export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
    headers: opts.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: unknown };
  if (!res.ok) throw new ApiError(errorText(data.error, `Request failed (${res.status})`), res.status);
  return data;
}

/** Where to go after signing in: a same-site path from `?next=`, else the chat (/app). */
export function safeNext(next: string | null | undefined): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/app";
}

/**
 * Where an admin finds the console, or null. In NeuralGTR Desktop it lives on the service the app is signed in to
 * (`server`), since the app's own server has no /admin.
 */
export function consoleUrl(adminUrl: string | null | undefined, server?: string): string | null {
  if (!adminUrl || !server) return adminUrl ?? null;
  return URL.canParse(adminUrl, server) ? new URL(adminUrl, server).href : null;
}

export const NUDGE_KEY = "neuralgtr.signupNudge";

/** What NUDGE_KEY holds after **No thanks**: the prompt never shows again in this browser. */
export const NUDGE_NEVER = "never";
/** **Maybe later** waits this many rounds before asking again. */
export const NUDGE_LATER_ROUNDS = 4;

/**
 * Guest sign-up prompt: counts messages sent since the last prompt (`stored`, NUDGE_KEY's value); after `every` of
 * them the chat offers (optionally) to sign up or sign in. Returns what to store and whether to show it.
 */
export function nudgeAfterSend(stored: string | null, every: number): { stored: string; show: boolean } {
  if (stored === NUDGE_NEVER) return { stored, show: false };
  const next = (Number(stored) || 0) + 1;
  return { stored: String(next), show: every > 0 && next >= every };
}

/** The count after **Maybe later**: the prompt comes back only after NUDGE_LATER_ROUNDS rounds of messages. */
export const nudgeLater = (every: number) => String(-(NUDGE_LATER_ROUNDS - 1) * every);

/** Short relative time: "just now", "5 min ago", "3 h ago", "2 d ago", else a date. */
export function ago(ms: number | null | undefined, now = Date.now()): string {
  const t = translator("common");
  if (!ms) return t("ago.never");
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 60) return t("ago.justNow");
  if (s < 3600) return t("ago.minutes", { count: Math.floor(s / 60) });
  if (s < 86_400) return t("ago.hours", { count: Math.floor(s / 3600) });
  if (s < 30 * 86_400) return t("ago.days", { count: Math.floor(s / 86_400) });
  return formatter().dateTime(ms, "short");
}

/** A readable device name from a user agent: "Chrome on macOS". */
export function deviceName(ua: string): string {
  const t = translator("common");
  // NeuralGTR Desktop's own requests (desktop/src/account.ts) name the app, not a browser.
  const browser = /NeuralGTR-Desktop\//.test(ua)
    ? "NeuralGTR Desktop"
    : /Edg\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : ua
              ? ua.split(/[\s/]/)[0]
              : t("device.unknownBrowser");
  const os = /iPhone|iPad/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X|Macintosh/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return os ? t("device.on", { browser, os }) : browser;
}

