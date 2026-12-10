import "server-only";

import { get } from "@/lib/server/accounts/db";
import { SITE_URL } from "@/lib/site-url";

import { renderMail, type MailMessage } from "./templates";

/**
 * Account email, shared by everything that sends one (docs/product/mail.md): one place that knows the provider, the
 * daily cap and the rules. Off unless configured. Sending never throws: an email is a courtesy on top of what the app
 * already did (the reset link exists, Settings → Devices shows the sign-in), so a failure is logged and the caller goes on.
 *
 * - `NEURALGTR_RESEND_API_KEY` + `NEURALGTR_MAIL_FROM` ("NeuralGTR <noreply@example.com>", a domain verified in
 *   Resend): sends through Resend's HTTP API.
 * - `NEURALGTR_MAIL=log` (development only, never in production): prints the email to the server log instead.
 * - `NEURALGTR_MAIL_DAILY_CAP` (default 90, under Resend's free 100 a day): emails per UTC day, counted in the database.
 */

export type MailResult = { ok: true; id: string } | { ok: false; reason: "off" | "cap" | "failed" };

type Transport = { kind: "resend"; key: string; from: string; replyTo: string } | { kind: "log"; from: string };

const DEFAULT_CAP = 90;
const RESEND_URL = "https://api.resend.com/emails";

/** The configured transport, or null when mail is off. A half-set configuration counts as off. */
function transport(env = process.env): Transport | null {
  const from = env.NEURALGTR_MAIL_FROM?.trim() || "";
  const key = env.NEURALGTR_RESEND_API_KEY?.trim() || "";
  if (key && /@[^\s@>]+\.[^\s@>]+>?$/.test(from)) return { kind: "resend", key, from, replyTo: env.NEURALGTR_MAIL_REPLY_TO?.trim() || "" };
  // Printing emails (and the reset links in them) to a production log would leak them, so `log` is development only.
  if (env.NEURALGTR_MAIL === "log" && env.NODE_ENV !== "production") return { kind: "log", from: from || "NeuralGTR <noreply@localhost>" };
  return null;
}

/** Whether this server sends account email (the sign-in page offers "Forgot password?" only then). */
export const mailEnabled = () => transport() !== null;

/** Where links in an email point: the site's configured address, never the request's Host (a forged one would send a reset link elsewhere). */
export const mailLink = (path: string) => `${SITE_URL}${path}`;

function dailyCap(): number {
  const n = Number(process.env.NEURALGTR_MAIL_DAILY_CAP);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_CAP;
}

/** Takes one of today's sends; false once the cap is reached. Atomic, so two processes can't both take the last one. */
async function takeSend(): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  const row = await get<{ sent: number }>(
    "INSERT INTO mail_days (day, sent) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET sent = mail_days.sent + 1 RETURNING sent",
    day,
  );
  return Number(row?.sent ?? Infinity) <= dailyCap();
}

/** Sends one email to `to`. Logs never carry the address or the content, only the kind and the outcome. */
export async function sendMail(to: string, message: MailMessage): Promise<MailResult> {
  const t = transport();
  if (!t) return { ok: false, reason: "off" };
  try {
    if (!(await takeSend())) {
      console.warn(`[mail] daily cap reached; not sending ${message.kind}`);
      return { ok: false, reason: "cap" };
    }
    const mail = renderMail(message);
    if (t.kind === "log") {
      console.info(`[mail] ${message.kind} to ${to}\nSubject: ${mail.subject}\n\n${mail.text}`);
      return { ok: true, id: "log" };
    }
    const res = await fetch(RESEND_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${t.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: t.from,
        to: [to],
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        ...(t.replyTo ? { reply_to: t.replyTo } : {}),
        tags: [{ name: "kind", value: message.kind.replace(/-/g, "_") }],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => null)) as { id?: unknown; message?: unknown } | null;
    if (!res.ok || typeof body?.id !== "string") {
      console.error(`[mail] ${message.kind} failed: HTTP ${res.status}${typeof body?.message === "string" ? ` ${body.message.slice(0, 200)}` : ""}`);
      return { ok: false, reason: "failed" };
    }
    return { ok: true, id: body.id };
  } catch (e) {
    console.error(`[mail] ${message.kind} failed: ${e instanceof Error ? e.message : String(e)}`);
    return { ok: false, reason: "failed" };
  }
}
