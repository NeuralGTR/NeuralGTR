import "server-only";

import { translator } from "@/lib/i18n/core";

/**
 * The emails NeuralGTR sends (docs/product/mail.md#what-it-sends): each one a subject, plain text and simple HTML made
 * from the same lines. Words come from the `mail` catalog; links are absolute addresses built by the caller.
 */
export type MailMessage =
  | { kind: "password-reset"; email: string; link: string; hours: number }
  | { kind: "confirm-email"; email: string; link: string; hours: number }
  | { kind: "new-device"; email: string; device: string; ip: string; at: number; accountLink: string }
  | { kind: "password-changed"; email: string; at: number; accountLink: string }
  | { kind: "email-changed"; email: string; next: string; at: number; accountLink: string }
  | { kind: "two-step-off"; email: string; at: number; accountLink: string };

export type MailKind = MailMessage["kind"];

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

const utc = (at: number) => new Date(at).toISOString().slice(0, 16).replace("T", " ");

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Paragraphs and at most one button, as text and as HTML that reads the same in every mail app. */
function build(subject: string, paragraphs: string[], button: { label: string; href: string } | null, footer: string): RenderedMail {
  const text = [...paragraphs.slice(0, 1), ...(button ? [`${button.label}: ${button.href}`] : []), ...paragraphs.slice(1), "--", footer].join("\n\n");
  const p = (s: string) => `<p style="margin:0 0 16px">${escape(s)}</p>`;
  const html = [
    '<!doctype html><html><body style="margin:0;padding:24px;background:#ffffff;color:#111111;font:15px/1.5 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">',
    '<div style="max-width:520px;margin:0 auto">',
    '<p style="margin:0 0 24px;font-weight:600;font-size:17px">NeuralGTR</p>',
    p(paragraphs[0]),
    button
      ? `<p style="margin:0 0 16px"><a href="${escape(button.href)}" style="display:inline-block;padding:10px 18px;border-radius:999px;background:#111111;color:#ffffff;text-decoration:none">${escape(button.label)}</a></p>`
      : "",
    ...paragraphs.slice(1).map(p),
    `<p style="margin:24px 0 0;color:#666666;font-size:13px">${escape(footer)}</p>`,
    "</div></body></html>",
  ].join("");
  return { subject, text, html };
}

export function renderMail(m: MailMessage): RenderedMail {
  const t = translator("mail");
  const footer = t("footer");
  const account = (link: string) => ({ label: t("accountLink"), href: link });
  switch (m.kind) {
    case "password-reset":
      return build(
        t("passwordReset.subject"),
        [t("passwordReset.body", { email: m.email, hours: m.hours }), t("passwordReset.ignore")],
        { label: t("passwordReset.button"), href: m.link },
        footer,
      );
    case "confirm-email":
      return build(
        t("confirmEmail.subject"),
        [t("confirmEmail.body", { email: m.email, hours: m.hours }), t("confirmEmail.ignore")],
        { label: t("confirmEmail.button"), href: m.link },
        footer,
      );
    case "new-device":
      return build(t("newDevice.subject"), [t("newDevice.body", { email: m.email, device: m.device, time: utc(m.at), ip: m.ip }), t("notYou")], account(m.accountLink), footer);
    case "password-changed":
      return build(t("passwordChanged.subject"), [t("passwordChanged.body", { email: m.email, time: utc(m.at) }), t("notYou")], account(m.accountLink), footer);
    case "email-changed":
      return build(t("emailChanged.subject"), [t("emailChanged.body", { email: m.email, next: m.next, time: utc(m.at) }), t("notYou")], account(m.accountLink), footer);
    case "two-step-off":
      return build(t("twoStepOff.subject"), [t("twoStepOff.body", { email: m.email, time: utc(m.at) }), t("notYou")], account(m.accountLink), footer);
  }
}
