/**
 * The account's sections in Settings for the native app (commands.ts; docs/product/accounts.md#in-settings): Profile, Security,
 * Devices, Usage, and what Your data does with the account. The same requests as components/account/account-settings.tsx, so the
 * service keeps every check, and the same words, made here.
 *
 * Passwords pass through once and are kept nowhere. The key for an authenticator app and recovery codes are in the answer
 * alone, to be shown: they never are in the state, which other parts read.
 */

import type { AccountDetails, DeviceSession, SecurityEvent, UsageSummary } from "@/lib/accounts/types";
import { percentUsed, untilText, type AllowanceMeter } from "@/lib/accounts/allowance";
import { ago, api, ApiError, deviceName } from "@/lib/accounts/client";
import { PASSWORD_MIN } from "@/lib/accounts/validate";
import { formatter, translator } from "@/lib/i18n/core";

import type { Command, Reach } from "./commands";
import { oneOf, text, type Fields } from "./fields";
import type { AccountActivityView, AccountChanged, AccountPageView, AccountUsageView } from "./protocol";

const secret = (a: Fields, name = "password") => (a[name] === undefined ? "" : text(a[name], name, 1024));
const short = (at: number) => formatter().dateTime(new Date(at), "short");
/** The service's own site: a passkey and a Google sign-in belong to its address, so they are added there. */
const site = ({ now }: Reach) => now().features.app?.server ?? "";

function methodName(method: string): string {
  const t = translator("account");
  switch (method) {
    case "password":
      return t("accountPage.methods.password");
    case "totp":
      return t("accountPage.methods.totp");
    case "recovery":
      return t("accountPage.methods.recovery");
    case "passkey":
      return t("accountPage.methods.passkey");
    case "google":
      return t("accountPage.methods.google");
    default:
      return method;
  }
}

function eventName(action: string): string {
  const t = translator("account");
  const names: Record<string, string> = {
    "auth.login": t("accountPage.events.authLogin"),
    "auth.login_failed": t("accountPage.events.authLoginFailed"),
    "auth.mfa_failed": t("accountPage.events.authMfaFailed"),
    "auth.passkey_failed": t("accountPage.events.authPasskeyFailed"),
    "auth.login_blocked": t("accountPage.events.authLoginBlocked"),
    "account.signup": t("accountPage.events.accountSignup"),
    "account.password_change": t("accountPage.events.accountPasswordChange"),
    "account.password_reset": t("accountPage.events.accountPasswordReset"),
    "account.email_change": t("accountPage.events.accountEmailChange"),
    "account.email_confirm": t("accountPage.events.accountEmailConfirm"),
    "account.2fa_enable": t("accountPage.events.account2faEnable"),
    "account.2fa_disable": t("accountPage.events.account2faDisable"),
    "account.recovery_codes": t("accountPage.events.accountRecoveryCodes"),
    "account.passkey_add": t("accountPage.events.accountPasskeyAdd"),
    "account.passkey_remove": t("accountPage.events.accountPasskeyRemove"),
    "account.google_link": t("accountPage.events.accountGoogleLink"),
    "account.google_unlink": t("accountPage.events.accountGoogleUnlink"),
    "account.session_revoke": t("accountPage.events.accountSessionRevoke"),
    "account.sessions_revoke": t("accountPage.events.accountSessionsRevoke"),
    "admin.user_update": t("accountPage.events.adminUserUpdate"),
    "admin.reset_link": t("accountPage.events.adminResetLink"),
    "admin.user_create": t("accountPage.events.adminUserCreate"),
  };
  return Object.hasOwn(names, action) ? names[action] : action;
}

function deviceLine(s: DeviceSession): string {
  const t = translator("account");
  const from = `${s.ip || t("accountPage.unknownIp")} ${t("accountPage.activeSignedIn", { ago: ago(s.lastSeenAt), value: short(s.createdAt) })}`;
  return s.method ? from + t("accountPage.with", { value: methodName(s.method) }) : from;
}

function usageView(u: UsageSummary): AccountUsageView {
  const t = translator("account");
  const compact = (n: number) => formatter().number(n, "compact");
  const now = Date.now();
  const meter = (label: string, m: AllowanceMeter | null | undefined) => {
    if (!m) return [];
    const used = percentUsed(m);
    const frees = m.resetsAt ? t("allowanceMeters.fullFreesUp", { untilText: untilText(m.resetsAt, now) }) : t("allowanceMeters.freesUpAsOlder");
    return [{ label, used, words: t("allowanceMeters.used", { pct: used }), frees }];
  };
  return {
    stats: [
      { label: t("accountPage.today"), value: String(u.today), hint: u.limit === null ? t("accountPage.noDailyLimit") : t("accountPage.ofPerDay", { limit: u.limit }) },
      { label: t("accountPage.last30Days"), value: compact(u.days.reduce((s, d) => s + d.requests, 0)), hint: t("accountPage.requests") },
      { label: t("accountPage.allTime"), value: compact(u.totals.requests), hint: t("accountPage.requests") },
      {
        label: t("accountPage.tokensAllTime"),
        value: compact(u.totals.promptTokens + u.totals.completionTokens),
        hint: t("accountPage.writtenByTheModel", { compact: compact(u.totals.completionTokens) }),
      },
    ],
    // As components/account/allowance-meters.tsx names them.
    allowance: u.allowance ? [...meter(t("allowanceMeters.fiveHours"), u.allowance.window), ...meter(t("allowanceMeters.sevenDays"), u.allowance.week)] : [],
    today: u.limit === null ? null : Math.min(100, (u.today / Math.max(1, u.limit)) * 100),
    days: u.days.map((d) => ({ day: d.day, requests: d.requests, words: `${d.day}: ${formatter().number(d.requests)}` })),
  };
}

function pageView(d: AccountDetails, r: Reach): AccountPageView {
  const t = translator("account");
  const { user } = d;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    since: t("accountPage.memberSince", { value: short(user.createdAt) }),
    badges: [
      ...(user.role === "admin" ? [{ words: t("accountPage.admin"), strong: true }] : []),
      ...(user.twoFactor ? [{ words: t("accountPage.n2faOn"), strong: false }] : []),
      ...(user.passkeys > 0 ? [{ words: t("accountPage.passkey"), strong: false }] : []),
      ...(user.google ? [{ words: t("accountPage.google"), strong: false }] : []),
    ],
    hasPassword: user.hasPassword,
    unconfirmed: d.mail && !user.emailVerified ? t("accountPage.emailNotConfirmed", { email: user.email }) : null,
    google: d.googleLink?.email ?? null,
    passkeys: d.passkeys.map((p) => ({
      id: p.id,
      name: p.name,
      synced: p.synced,
      line: `${t("accountPage.added", { value: short(p.createdAt) })} ${p.lastUsedAt ? t("accountPage.used", { ago: ago(p.lastUsedAt) }) : t("accountPage.notUsedYet")}`,
    })),
    password: d.passwordChangedAt ? t("accountPage.lastChangedChangingIt", { ago: ago(d.passwordChangedAt) }) : t("accountPage.notSetYet"),
    passwordRule: t("accountPage.atLeastCharacters", { passwordMin: PASSWORD_MIN }),
    twoFactor: user.twoFactor,
    twoFactorHint: user.twoFactor ? t("accountPage.onSignInAsks", { recoveryCodesLeft: d.recoveryCodesLeft }) : t("accountPage.offAddACode"),
    devices: d.sessions.map((s) => ({ id: s.id, name: deviceName(s.userAgent), line: deviceLine(s), admin: s.admin === true, current: s.current })),
    usage: usageView(d.usage),
    site: site(r),
  };
}

const load = async (r: Reach) => pageView(await api<AccountDetails>("/api/account"), r);

/**
 * Makes a change and answers how it went, with the account as it is after it. A refusal is part of the answer: an account
 * without a password is told where to confirm it is them (`confirm`), which only the service decides.
 */
async function change(r: Reach, does: () => Promise<Partial<AccountChanged> | string | void>): Promise<AccountChanged> {
  let done: Partial<AccountChanged> | string | void;
  try {
    done = await does();
  } catch (e) {
    return { said: null, error: e instanceof Error ? e.message : String(e), confirm: e instanceof ApiError && e.status === 403, account: null };
  }
  const more = typeof done === "string" ? { said: done } : done;
  // The sidebar has its own copy of the name.
  await r.now().account.refresh();
  // The change is made: a page that can't be read again just now doesn't make it a failure.
  const account = await load(r).catch(() => null);
  return { said: null, error: null, confirm: false, account, ...more };
}

/** Everything of the account here goes, as after signing out (hooks/use-account.ts). */
const leave = (r: Reach) => r.now().account.signOut();

export const accountCommands: Record<string, Command> = {
  "account.page": (_a, r) => load(r),
  "account.activity": async (): Promise<AccountActivityView[]> => {
    const t = translator("account");
    const { events } = await api<{ events: SecurityEvent[] }>("/api/account/activity");
    return events.map((e) => ({
      id: e.id,
      name: eventName(e.action),
      newDevice: e.newDevice === true,
      byStaff: e.byStaff,
      line: t("accountPage.activityDetails", {
        when: formatter().dateTime(new Date(e.at), "full"),
        device: e.device || "none",
        method: e.method ? methodName(e.method) : "none",
        ip: e.ip || "none",
      }),
    }));
  },
  "account.name": (a, r) =>
    change(r, async () => {
      await api("/api/account", { method: "PATCH", body: { name: text(a.name, "name", 80) } });
      return translator("account")("accountPage.nameSaved");
    }),
  "account.email": (a, r) =>
    change(r, async () => {
      const { mail } = await api<AccountDetails>("/api/account");
      await api("/api/account/email", { body: { email: text(a.email, "email", 320), password: secret(a) } });
      return translator("account")("accountPage.emailChanged", { confirm: mail ? "yes" : "no" });
    }),
  /** Sends a new link to confirm the address. */
  "account.confirmEmail": (_a, r) =>
    change(r, async () => {
      const { user } = await api<AccountDetails>("/api/account");
      await api("/api/account/email/confirm", { body: {} });
      return translator("account")("accountPage.confirmLinkSent", { email: user.email });
    }),
  "account.password": (a, r) =>
    change(r, async () => {
      const t = translator("account");
      const next = secret(a, "next");
      if (next !== secret(a, "again")) throw new Error(t("accountPage.passwordsDontMatch"));
      await api("/api/account/password", { body: { current: secret(a), next } });
      return t("accountPage.passwordChanged");
    }),
  "account.removePasskey": (a, r) =>
    change(r, async () => {
      await api(`/api/account/passkeys/${encodeURIComponent(text(a.id, "id", 400))}`, { method: "DELETE", body: { password: secret(a) } });
      return translator("account")("accountPage.passkeyRemoved", { name: text(a.name, "name", 200) });
    }),
  /**
   * Two-step sign-in, one step at a time: `setup` answers the key for the authenticator app, `enable` turns it on with a code of
   * it and answers the recovery codes, `recovery` makes new ones, `disable` turns it off.
   */
  "account.2fa": (a, r) =>
    change(r, async () => {
      const step = oneOf(a.step, ["setup", "enable", "recovery", "disable"] as const, "step");
      const body = { action: step, ...(step === "enable" ? { code: text(a.code, "code", 40) } : { password: secret(a) }) };
      const got = await api<{ secret?: string; uri?: string; recoveryCodes?: string[] }>("/api/account/2fa", { body });
      if (step === "setup") return { setup: { key: got.secret ?? "", link: got.uri ?? "" } };
      if (step === "disable") return translator("account")("accountPage.twoStepOff");
      return { codes: got.recoveryCodes ?? [] };
    }),
  "account.signOutDevice": (a, r) => change(r, async () => void (await api(`/api/account/sessions/${encodeURIComponent(text(a.id, "id", 400))}`, { method: "DELETE" }))),
  "account.signOutOthers": (_a, r) =>
    change(r, async () => {
      const { count } = await api<{ count: number }>("/api/account/sessions", { method: "DELETE" });
      return translator("account")("accountPage.signedOutDevices", { count });
    }),
  "account.signOutEverywhere": async (_a, r) => {
    await api("/api/account/sessions?everywhere=1", { method: "DELETE" });
    await leave(r);
  },
  /** The account's own data as a file: profile, devices, usage and activity. */
  "account.export": async () => ({ name: "neuralgtr-account.json", text: `${JSON.stringify(await api<unknown>("/api/account/export"), null, 2)}\n` }),
  /** For good. The service checks the password; the email typed out is checked here too, not only by a button. */
  "account.delete": async (a, r) => {
    const { user } = await api<AccountDetails>("/api/account");
    if (text(a.email, "email", 320).trim().toLowerCase() !== user.email) throw new Error(translator("account")("accountPage.typeToConfirm", { email: user.email }));
    const gone = await api("/api/account", { method: "DELETE", body: { password: secret(a) } }).then(
      () => null,
      (e: unknown) => e,
    );
    if (gone) return { said: null, error: gone instanceof Error ? gone.message : String(gone), confirm: gone instanceof ApiError && gone.status === 403, account: null };
    await leave(r);
    return null;
  },
};
