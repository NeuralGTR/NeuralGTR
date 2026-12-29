"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { LogoLockup } from "@/components/ui/icons";
import { track } from "@/lib/analytics/client";
import { api, safeNext } from "@/lib/accounts/client";
import { cancelPasskeyAutofill, passkeyError, passkeysSupported, signInWithPasskey, signInWithPasskeyAutofill } from "@/lib/accounts/passkeys";
import type { SessionInfo } from "@/lib/accounts/types";
import { PASSWORD_MIN } from "@/lib/accounts/validate";

import { BotCheck } from "./bot-check";
import { Button, Field, GoogleGlyph, KeyGlyph, Notice } from "./ui";

type Step = "signin" | "signup" | "mfa" | "reset" | "forgot" | "confirm";

/**
 * /login: sign in, create an account, the two-step code, and set-password links
 * (`/login?reset=TOKEN`), and "Forgot password?" when the server sends email (docs/product/mail.md#forgot-password).
 * `/login?confirm=TOKEN` confirms an email address (docs/product/mail.md#confirming-the-address). Sign-up and "Forgot
 * password?" show the bot check when the server has it on (docs/product/accounts.md#bot-check).
 * `?next=/path` returns there afterwards; `?mode=signup` opens sign-up.
 */
export function AuthPage() {
  const t = useTranslations("account.authPage");
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const resetToken = params.get("reset");
  const confirmToken = params.get("confirm");
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [step, setStep] = useState<Step>(
    confirmToken ? "confirm" : resetToken ? "reset" : params.get("mfa") ? "mfa" : params.get("mode") === "signup" ? "signup" : "signin",
  );
  const [error, setError] = useState<string | null>(() => {
    const code = params.get("google_error");
    if (!code) return null;
    const known: Record<string, string> = {
      terms: t("googleErrors.terms"),
      denied: t("googleErrors.denied"),
      expired: t("googleErrors.expired"),
      email_exists: t("googleErrors.emailExists"),
      blocked: t("googleErrors.blocked"),
      unverified: t("googleErrors.unverified"),
      closed: t("googleErrors.closed"),
      invite: t("googleErrors.invite"),
      not_connected: t("googleErrors.notConnected"),
      already_linked: t("googleErrors.alreadyLinked"),
      other_linked: t("googleErrors.otherLinked"),
      only_way: t("googleErrors.onlyWay"),
      failed: t("googleErrors.failed"),
    };
    return known[code] ?? t("googleErrors.failed");
  });
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetEmail, setResetEmail] = useState<string | null>(null);
  const [confirmedEmail, setConfirmedEmail] = useState<string | null>(null);
  const [botToken, setBotToken] = useState<string | null>(null);
  const [botRound, setBotRound] = useState(0);
  const [canPasskey, setCanPasskey] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [form, setForm] = useState({ email: "", name: "", password: "", confirm: "", invite: params.get("invite") ?? "", code: "" });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCanPasskey(passkeysSupported());
    api<SessionInfo>("/api/auth/session")
      .then((s) => {
        setInfo(s);
        if (s.user && !resetToken && !confirmToken) window.location.replace(next);
      })
      .catch(() => setInfo({ mode: "off", user: null, signup: "closed", announcement: "", signupPromptEvery: 0 }));
    if (resetToken) {
      api<{ email: string }>(`/api/auth/reset?token=${encodeURIComponent(resetToken)}`)
        .then((r) => setResetEmail(r.email))
        .catch((e: Error) => setError(e.message));
    }
    if (confirmToken) {
      api<{ email: string }>("/api/auth/confirm-email", { body: { token: confirmToken } })
        .then((r) => setConfirmedEmail(r.email))
        .catch((e: Error) => setError(e.message));
    }
  }, [next, resetToken, confirmToken]);

  // Passkey first: while the sign-in form is open, the email field's autofill offers this site's passkeys.
  const [autofillRound, setAutofillRound] = useState(0);
  useEffect(() => {
    // A few re-arms after failures (an expired challenge), never a loop when the server is down.
    if (step !== "signin" || !info || info.mode === "off" || info.user || autofillRound > 3) return;
    let live = true;
    signInWithPasskeyAutofill()
      .then((user) => {
        if (user && live) window.location.replace(next);
      })
      .catch((err) => {
        if (!live) return;
        setError(passkeyError(err));
        setAutofillRound((n) => n + 1);
      });
    return () => {
      live = false;
      cancelPasskeyAutofill();
    };
  }, [step, info, next, autofillRound]);

  const go = (s: Step) => {
    setStep(s);
    setError(null);
  };

  const passkey = async () => {
    setError(null);
    setBusy(true);
    try {
      await signInWithPasskey();
      window.location.replace(next);
    } catch (err) {
      setError(passkeyError(err));
      setBusy(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (step === "signup" && !agreed) {
      setError(t("mustAgree"));
      return;
    }
    if ((step === "signup" || step === "reset") && form.password !== form.confirm) {
      setError(t("passwordsDontMatch"));
      return;
    }
    const botCheck = (step === "signup" || step === "forgot") && info?.botCheck ? botToken : undefined;
    if (botCheck === null) {
      setError(t("botCheckNeeded"));
      return;
    }
    // The token works once: whatever the answer, the widget starts a new round.
    if (botCheck) setBotRound((r) => r + 1);
    setBusy(true);
    try {
      if (step === "signin") {
        const r = await api<{ mfa?: boolean }>("/api/auth/login", { body: { email: form.email, password: form.password } });
        if (r.mfa) {
          go("mfa");
          setBusy(false);
          return;
        }
      } else if (step === "signup") {
        await api("/api/auth/signup", { body: { email: form.email, name: form.name, password: form.password, invite: form.invite, acceptTerms: agreed, botCheck } });
        track("signup", { method: "password" });
      } else if (step === "mfa") {
        await api("/api/auth/login/verify", { body: { code: form.code } });
      } else if (step === "forgot") {
        await api("/api/auth/forgot", { body: { email: form.email, botCheck } });
        setDone(t("forgot.sent", { email: form.email }));
        go("signin");
        setBusy(false);
        return;
      } else {
        await api("/api/auth/reset", { body: { token: resetToken, password: form.password } });
        setDone(t("passwordSet"));
        setForm((f) => ({ ...f, email: resetEmail ?? f.email, password: "", confirm: "" }));
        window.history.replaceState(null, "", "/login");
        go("signin");
        setBusy(false);
        return;
      }
      window.location.replace(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  if (info?.mode === "off") {
    return (
      <Shell>
        <h1 className="text-2xl font-semibold tracking-tight">{t("accountsAreOff")}</h1>
        <p className="mt-2 text-sm text-muted">{t("thisServerRunsWithout")}</p>
        <Link href="/app" className="mt-6 inline-block text-sm underline underline-offset-4">
          {t("backToChat")}
        </Link>
      </Shell>
    );
  }

  if (step === "confirm") {
    return (
      <Shell>
        <h1 className="text-2xl font-semibold tracking-tight">{t("titles.confirm")}</h1>
        <p className="mt-2 text-sm leading-5 text-muted">
          {confirmedEmail ? t("subtitles.confirmed", { email: confirmedEmail }) : error ? null : t("subtitles.checkingLink")}
        </p>
        <div className="mt-7 flex flex-col gap-4">
          <Notice>{error}</Notice>
          {(confirmedEmail || error) && (
            <Link href={confirmedEmail ? next : "/app?settings=profile"} className="self-start text-sm text-foreground underline underline-offset-4">
              {confirmedEmail ? t("continue") : t("openAccount")}
            </Link>
          )}
        </div>
      </Shell>
    );
  }

  const adminConsole = info?.console === true;
  const title = { signin: adminConsole ? t("titles.adminConsole") : t("titles.welcomeBack"), signup: t("titles.signup"), mfa: t("titles.mfa"), reset: t("titles.reset"), forgot: t("titles.forgot") }[step];
  const subtitle = {
    signin: adminConsole
      ? t("subtitles.adminConsole")
      : t("subtitles.signin"),
    signup: t("subtitles.signup"),
    mfa: t("subtitles.mfa"),
    reset: resetEmail ? t("subtitles.resetFor", { email: resetEmail }) : t("subtitles.checkingLink"),
    forgot: t("subtitles.forgot"),
  }[step];
  const signupOpen = info?.signup !== "closed";
  const googleHref = (() => {
    const p = new URLSearchParams({ intent: step === "signup" ? "signup" : "signin", next });
    if (step === "signup") {
      p.set("acceptTerms", "1");
      if (form.invite) p.set("invite", form.invite);
    }
    return `/api/auth/google?${p.toString()}`;
  })();

  return (
    <Shell>
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm leading-5 text-muted">{subtitle}</p>

      <form onSubmit={submit} className="mt-7 flex flex-col gap-4" noValidate>
        {done && <Notice kind="ok">{done}</Notice>}
        {step === "signup" && params.get("google") === "create" && <Notice kind="info">{t("googleCreate")}</Notice>}
        {step === "signup" && (
          <Field label={t("name")} autoComplete="name" value={form.name} onChange={set("name")} required maxLength={80} />
        )}
        {(step === "signin" || step === "signup" || step === "forgot") && (
          <Field
            label={t("email")}
            type="email"
            autoComplete={step === "signin" ? "username webauthn" : "email"}
            required
            autoFocus
            value={form.email}
            onChange={set("email")}
          />
        )}
        {(step === "signin" || step === "signup" || step === "reset") && (
          <Field
            label={step === "signin" ? t("password") : t("newPassword")}
            type="password"
            autoComplete={step === "signin" ? "current-password" : "new-password"}
            required
            autoFocus={step === "reset"}
            value={form.password}
            onChange={set("password")}
            hint={step === "signin" ? undefined : t("atLeastCharactersA", { passwordMin: PASSWORD_MIN })}
          />
        )}
        {(step === "signup" || step === "reset") && (
          <Field label={t("confirmPassword")} type="password" autoComplete="new-password" required value={form.confirm} onChange={set("confirm")} />
        )}
        {step === "signup" && info?.signup === "invite" && (
          <Field label={t("inviteCode")} required value={form.invite} onChange={set("invite")} placeholder={t("gtrXxxxXxxx")} autoComplete="off" />
        )}
        {step === "mfa" && (
          <Field
            label={t("code")}
            inputMode="text"
            autoComplete="one-time-code"
            autoFocus
            required
            value={form.code}
            onChange={set("code")}
            placeholder="123456"
          />
        )}
        {step === "signup" && (
          <label className="flex items-start gap-2.5 text-sm text-muted">
            <input type="checkbox" required checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" />
            <span>
              {t.rich("agreeToTerms", {
                terms: (c) => (
                  <Link href="/terms" target="_blank" className="text-foreground underline underline-offset-4">
                    {c}
                  </Link>
                ),
                privacy: (c) => (
                  <Link href="/privacy-policy" target="_blank" className="text-foreground underline underline-offset-4">
                    {c}
                  </Link>
                ),
              })}
            </span>
          </label>
        )}
        {(step === "signup" || step === "forgot") && info?.botCheck && <BotCheck siteKey={info.botCheck} round={botRound} onToken={setBotToken} />}
        <Notice>{error}</Notice>
        <Button type="submit" variant="primary" busy={busy} disabled={step === "reset" && !resetEmail} className="mt-1 py-2.5">
          {step === "signin"
            ? t("signIn")
            : step === "signup"
              ? t("createAccount")
              : step === "mfa"
                ? t("verify")
                : step === "forgot"
                  ? t("forgot.send")
                  : t("setPassword")}
        </Button>
        {step === "signin" && canPasskey && (
          <>
            <div className="flex items-center gap-3 text-xs text-muted" aria-hidden>
              <span className="h-px flex-1 bg-border" />
              {t("or")}
              <span className="h-px flex-1 bg-border" />
            </div>
            <Button onClick={() => void passkey()} busy={busy} className="py-2.5">
              <KeyGlyph />
              {t("signInWithA")}
            </Button>
          </>
        )}
        {(step === "signin" || step === "signup") && info?.google && (
          <>
            {step === "signup" && (
              <div className="flex items-center gap-3 text-xs text-muted" aria-hidden>
                <span className="h-px flex-1 bg-border" />
                {t("or")}
                <span className="h-px flex-1 bg-border" />
              </div>
            )}
            <a
              href={googleHref}
              onClick={(e) => {
                if (step === "signup" && !agreed) {
                  e.preventDefault();
                  setError(t("mustAgree"));
                }
              }}
              className="inline-flex min-h-10 items-center justify-center gap-2.5 rounded-full border border-border bg-background px-4 py-2.5 text-sm font-medium hover:bg-hover"
            >
              <GoogleGlyph />
              {t("continueWithGoogle")}
            </a>
          </>
        )}
      </form>

      <div className="mt-6 flex flex-col gap-3 text-sm text-muted">
        {step === "signin" && signupOpen && (
          <p className="flex flex-wrap gap-x-1.5">
            {t("newHere")}
            <button type="button" onClick={() => go("signup")} className="text-foreground underline underline-offset-4">
              {t("createAnAccount")}
            </button>
          </p>
        )}
        {step === "signin" && !signupOpen && !adminConsole && <p>{t("signUpIsClosed")}</p>}
        {step === "signin" &&
          (info?.mail ? (
            <button type="button" onClick={() => go("forgot")} className="self-start text-foreground underline underline-offset-4">
              {t("forgot.link")}
            </button>
          ) : (
            <p>{t("forgotYourPasswordAsk")}</p>
          ))}
        {step === "forgot" && (
          <button type="button" onClick={() => go("signin")} className="self-start text-foreground underline underline-offset-4">
            {t("forgot.back")}
          </button>
        )}
        {step === "signup" && (
          <p className="flex flex-wrap gap-x-1.5">
            {t("haveAnAccount")}
            <button type="button" onClick={() => go("signin")} className="text-foreground underline underline-offset-4">
              {t("signIn")}
            </button>
          </p>
        )}
        {step === "mfa" && (
          <button type="button" onClick={() => go("signin")} className="self-start text-foreground underline underline-offset-4">
            {t("useADifferentAccount")}
          </button>
        )}
        {info?.mode === "optional" && !adminConsole && (
          <Link href="/app" className="text-foreground underline underline-offset-4">
            {t("continueWithoutAnAccount")}
          </Link>
        )}
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const t = useTranslations("account.authPage");
  return (
    <main className="flex min-h-dvh flex-col items-center bg-background px-4 py-10 text-foreground sm:justify-center">
      <div className="w-full max-w-sm">
        <Link href="/" aria-label={t("neuralgtr")} className="mb-10 inline-block">
          <LogoLockup height={24} />
        </Link>
        {children}
      </div>
    </main>
  );
}
