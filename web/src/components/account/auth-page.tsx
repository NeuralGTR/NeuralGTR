"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { LogoLockup } from "@/components/ui/icons";
import { api, safeNext } from "@/lib/accounts/client";
import { cancelPasskeyAutofill, passkeyError, passkeysSupported, signInWithPasskey, signInWithPasskeyAutofill } from "@/lib/accounts/passkeys";
import type { SessionInfo } from "@/lib/accounts/types";
import { PASSWORD_MIN } from "@/lib/accounts/validate";

import { Button, Field, KeyGlyph, Notice } from "./ui";

type Step = "signin" | "signup" | "mfa" | "reset";

/**
 * /login: sign in, create an account, the two-step code, and set-password links
 * (`/login?reset=TOKEN`). `?next=/path` returns there afterwards; `?mode=signup` opens sign-up.
 */
export function AuthPage() {
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const resetToken = params.get("reset");
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [step, setStep] = useState<Step>(resetToken ? "reset" : params.get("mode") === "signup" ? "signup" : "signin");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetEmail, setResetEmail] = useState<string | null>(null);
  const [canPasskey, setCanPasskey] = useState(false);
  const [form, setForm] = useState({ email: "", name: "", password: "", confirm: "", invite: params.get("invite") ?? "", code: "" });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCanPasskey(passkeysSupported());
    api<SessionInfo>("/api/auth/session")
      .then((s) => {
        setInfo(s);
        if (s.user && !resetToken) window.location.replace(next);
      })
      .catch(() => setInfo({ mode: "off", user: null, signup: "closed", announcement: "", signupPromptEvery: 0 }));
    if (resetToken) {
      api<{ email: string }>(`/api/auth/reset?token=${encodeURIComponent(resetToken)}`)
        .then((r) => setResetEmail(r.email))
        .catch((e: Error) => setError(e.message));
    }
  }, [next, resetToken]);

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
    if ((step === "signup" || step === "reset") && form.password !== form.confirm) {
      setError("The passwords don't match.");
      return;
    }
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
        await api("/api/auth/signup", { body: { email: form.email, name: form.name, password: form.password, invite: form.invite } });
      } else if (step === "mfa") {
        await api("/api/auth/login/verify", { body: { code: form.code } });
      } else {
        await api("/api/auth/reset", { body: { token: resetToken, password: form.password } });
        setDone("Password set. Sign in with it now.");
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
        <h1 className="text-2xl font-semibold tracking-tight">Accounts are off</h1>
        <p className="mt-2 text-sm text-muted">This server runs without accounts. Your chats stay in your browser.</p>
        <Link href="/app" className="mt-6 inline-block text-sm underline underline-offset-4">
          Back to chat
        </Link>
      </Shell>
    );
  }

  const adminConsole = info?.console === true;
  const title = { signin: adminConsole ? "Admin console" : "Welcome back", signup: "Create your account", mfa: "Two-step verification", reset: "Set a new password" }[step];
  const subtitle = {
    signin: adminConsole
      ? "Sign in with an admin account's passkey, or its password and two-step code."
      : "Sign in to keep your usage, devices and security in one place.",
    signup: "Free. Your chats, projects and memories sync across your devices, encrypted.",
    mfa: "Enter the 6-digit code from your authenticator app, or one of your recovery codes.",
    reset: resetEmail ? `For ${resetEmail}.` : "Checking your link…",
  }[step];
  const signupOpen = info?.signup !== "closed";

  return (
    <Shell>
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm leading-5 text-muted">{subtitle}</p>

      <form onSubmit={submit} className="mt-7 flex flex-col gap-4" noValidate>
        {done && <Notice kind="ok">{done}</Notice>}
        {step === "signup" && (
          <Field label="Name" autoComplete="name" value={form.name} onChange={set("name")} placeholder="Optional" maxLength={80} />
        )}
        {(step === "signin" || step === "signup") && (
          <Field
            label="Email"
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
            label={step === "signin" ? "Password" : "New password"}
            type="password"
            autoComplete={step === "signin" ? "current-password" : "new-password"}
            required
            autoFocus={step === "reset"}
            value={form.password}
            onChange={set("password")}
            hint={step === "signin" ? undefined : `At least ${PASSWORD_MIN} characters. A few random words work well.`}
          />
        )}
        {(step === "signup" || step === "reset") && (
          <Field label="Confirm password" type="password" autoComplete="new-password" required value={form.confirm} onChange={set("confirm")} />
        )}
        {step === "signup" && info?.signup === "invite" && (
          <Field label="Invite code" required value={form.invite} onChange={set("invite")} placeholder="GTR-XXXX-XXXX" autoComplete="off" />
        )}
        {step === "mfa" && (
          <Field
            label="Code"
            inputMode="text"
            autoComplete="one-time-code"
            autoFocus
            required
            value={form.code}
            onChange={set("code")}
            placeholder="123456"
          />
        )}
        <Notice>{error}</Notice>
        <Button type="submit" variant="primary" busy={busy} disabled={step === "reset" && !resetEmail} className="mt-1 py-2.5">
          {step === "signin" ? "Sign in" : step === "signup" ? "Create account" : step === "mfa" ? "Verify" : "Set password"}
        </Button>
        {step === "signin" && canPasskey && (
          <>
            <div className="flex items-center gap-3 text-xs text-muted" aria-hidden>
              <span className="h-px flex-1 bg-border" />
              or
              <span className="h-px flex-1 bg-border" />
            </div>
            <Button onClick={() => void passkey()} busy={busy} className="py-2.5">
              <KeyGlyph />
              Sign in with a passkey
            </Button>
          </>
        )}
      </form>

      <div className="mt-6 flex flex-col gap-3 text-sm text-muted">
        {step === "signin" && signupOpen && (
          <p>
            New here?{" "}
            <button type="button" onClick={() => go("signup")} className="text-foreground underline underline-offset-4">
              Create an account
            </button>
          </p>
        )}
        {step === "signin" && !signupOpen && !adminConsole && <p>Sign-up is closed on this server. Ask an admin for an account.</p>}
        {step === "signin" && <p>Forgot your password? Ask an admin for a set-password link.</p>}
        {step === "signup" && (
          <p>
            Have an account?{" "}
            <button type="button" onClick={() => go("signin")} className="text-foreground underline underline-offset-4">
              Sign in
            </button>
          </p>
        )}
        {step === "mfa" && (
          <button type="button" onClick={() => go("signin")} className="self-start text-foreground underline underline-offset-4">
            Use a different account
          </button>
        )}
        {info?.mode === "optional" && !adminConsole && (
          <Link href="/app" className="text-foreground underline underline-offset-4">
            Continue without an account
          </Link>
        )}
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center bg-background px-4 py-10 text-foreground sm:justify-center">
      <div className="w-full max-w-sm">
        <Link href="/" aria-label="NeuralGTR" className="mb-10 inline-block">
          <LogoLockup height={24} />
        </Link>
        {children}
      </div>
    </main>
  );
}
