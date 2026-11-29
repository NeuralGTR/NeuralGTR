"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { DownloadIcon, MonitorIcon, SettingsIcon, SparkleIcon } from "@/components/ui/icons";
import { useDesktopAccount } from "@/hooks/use-desktop-account";
import { ago, api, compact, deviceName } from "@/lib/accounts/client";
import { addPasskey, passkeyError, passkeysSupported } from "@/lib/accounts/passkeys";
import { clearSyncedLocalData } from "@/lib/sync/client";
import type { AccountDetails, PasskeyInfo, PublicUser, SecurityEvent } from "@/lib/accounts/types";
import { PASSWORD_MIN } from "@/lib/accounts/validate";

import { AllowanceMeters } from "./allowance-meters";
import { Avatar, Badge, Bars, Button, Field, KeyGlyph, Notice, PageHeader, Row, SectionNav, Stat } from "./ui";

type SectionId = "profile" | "security" | "devices" | "usage" | "data";

const SECTIONS: { id: SectionId; label: string; icon: ReactNode }[] = [
  { id: "profile", label: "Profile", icon: <SettingsIcon size={17} /> },
  { id: "security", label: "Security", icon: <LockGlyph /> },
  { id: "devices", label: "Devices", icon: <MonitorIcon size={17} /> },
  { id: "usage", label: "Usage", icon: <SparkleIcon size={17} /> },
  { id: "data", label: "Data & deletion", icon: <DownloadIcon size={17} /> },
];

function LockGlyph() {
  return (
    <svg width={17} height={17} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
      <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

/** /account: the signed-in person's profile, security, devices, usage and data. */
export function AccountPage() {
  const [data, setData] = useState<AccountDetails | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [section, setSection] = useState<SectionId>("profile");

  const load = useCallback(async () => {
    try {
      setData(await api<AccountDetails>("/api/account"));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/Sign in/.test(msg)) window.location.replace("/login?next=/account");
      else setLoadError(msg);
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      {/* Admin panel and Sign out are in the sidebar's account menu, not repeated here. */}
      <PageHeader title="Account" />
      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col md:flex-row">
        <SectionNav sections={SECTIONS} value={section} onChange={setSection} label="Account sections" />
        <main className="min-h-0 flex-1 overflow-y-auto px-5 pb-10 sm:px-8 md:pt-6">
          <h2 className="mt-6 mb-1 text-2xl font-semibold tracking-tight md:mt-1">{SECTIONS.find((s) => s.id === section)!.label}</h2>
          {loadError && <Notice>{loadError}</Notice>}
          {!data && !loadError && <p className="py-6 text-sm text-muted">Loading…</p>}
          {data && section === "profile" && <Profile user={data.user} onChange={load} />}
          {data && section === "security" && <Security data={data} onChange={load} />}
          {data && section === "devices" && <Devices data={data} onChange={load} />}
          {data && section === "usage" && <Usage data={data} />}
          {data && section === "data" && <DataSection user={data.user} />}
        </main>
      </div>
    </div>
  );
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setMsg(null);
    try {
      const text = await fn();
      if (text) setMsg({ kind: "ok", text });
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  const notice = msg && <Notice kind={msg.kind}>{msg.text}</Notice>;
  return { busy, run, notice };
}

function Profile({ user, onChange }: { user: PublicUser; onChange: () => void }) {
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [password, setPassword] = useState("");
  const nameAction = useAction();
  const emailAction = useAction();
  return (
    <>
      <Row title="You" hint={`Member since ${new Date(user.createdAt).toLocaleDateString()}.`}>
        <div className="flex items-center gap-3">
          <Avatar name={user.name} email={user.email} size={40} />
          <div className="flex flex-wrap gap-1.5">
            {user.role === "admin" && <Badge tone="strong">Admin</Badge>}
            {user.twoFactor && <Badge>2FA on</Badge>}
            {user.passkeys > 0 && <Badge>Passkey</Badge>}
          </div>
        </div>
      </Row>
      <Row title="Display name" hint="How NeuralGTR greets you. Not shared with anyone." stack>
        <form
          className="flex flex-col gap-3 sm:max-w-md"
          onSubmit={(e) => {
            e.preventDefault();
            void nameAction.run(async () => {
              await api("/api/account", { method: "PATCH", body: { name } });
              onChange();
              return "Saved.";
            });
          }}
        >
          <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" />
          {nameAction.notice}
          <Button type="submit" variant="primary" busy={nameAction.busy} disabled={name === user.name} className="self-start">
            Save name
          </Button>
        </form>
      </Row>
      <Row title="Email" hint="You sign in with it. Changing it needs your password." stack>
        <form
          className="flex flex-col gap-3 sm:max-w-md"
          onSubmit={(e) => {
            e.preventDefault();
            void emailAction.run(async () => {
              await api("/api/account/email", { body: { email, password } });
              setPassword("");
              onChange();
              return "Email changed. Your other devices were signed out.";
            });
          }}
        >
          <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          {email.trim().toLowerCase() !== user.email && (
            <Field label="Current password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          )}
          {emailAction.notice}
          <Button
            type="submit"
            variant="primary"
            busy={emailAction.busy}
            disabled={email.trim().toLowerCase() === user.email || !password}
            className="self-start"
          >
            Change email
          </Button>
        </form>
      </Row>
    </>
  );
}

function Security({ data, onChange }: { data: AccountDetails; onChange: () => void }) {
  const pw = useAction();
  const [pwForm, setPwForm] = useState({ current: "", next: "", confirm: "" });
  const changePassword = (e: FormEvent) => {
    e.preventDefault();
    void pw.run(async () => {
      if (pwForm.next !== pwForm.confirm) throw new Error("The new passwords don't match.");
      await api("/api/account/password", { body: { current: pwForm.current, next: pwForm.next } });
      setPwForm({ current: "", next: "", confirm: "" });
      onChange();
      return "Password changed. Your other devices were signed out.";
    });
  };
  return (
    <>
      <Passkeys data={data} onChange={onChange} />
      <Row
        title="Password"
        hint={data.passwordChangedAt ? `Last changed ${ago(data.passwordChangedAt)}. Changing it signs out your other devices.` : "Not set yet."}
        stack
      >
        <form className="flex flex-col gap-3 sm:max-w-md" onSubmit={changePassword}>
          <Field label="Current password" type="password" autoComplete="current-password" value={pwForm.current} onChange={(e) => setPwForm({ ...pwForm, current: e.target.value })} />
          <Field
            label="New password"
            type="password"
            autoComplete="new-password"
            value={pwForm.next}
            onChange={(e) => setPwForm({ ...pwForm, next: e.target.value })}
            hint={`At least ${PASSWORD_MIN} characters.`}
          />
          <Field label="Confirm new password" type="password" autoComplete="new-password" value={pwForm.confirm} onChange={(e) => setPwForm({ ...pwForm, confirm: e.target.value })} />
          {pw.notice}
          <Button type="submit" variant="primary" busy={pw.busy} disabled={!pwForm.current || !pwForm.next} className="self-start">
            Change password
          </Button>
        </form>
      </Row>
      <TwoFactor data={data} onChange={onChange} />
    </>
  );
}

function TwoFactor({ data, onChange }: { data: AccountDetails; onChange: () => void }) {
  const a = useAction();
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const on = data.user.twoFactor;

  if (codes) {
    return (
      <Row title="Save your recovery codes" hint="Each works once, if you lose your phone. They won't be shown again." stack>
        <pre className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg border border-border bg-code px-4 py-3 font-mono text-sm sm:max-w-md">
          {codes.map((c) => (
            <span key={c}>{c}</span>
          ))}
        </pre>
        <div className="flex gap-2">
          <CopyButton text={codes.join("\n")} label="Copy codes" showText className="rounded-full border border-border px-3 py-2 text-sm hover:bg-hover" />
          <Button variant="primary" onClick={() => setCodes(null)}>
            I saved them
          </Button>
        </div>
      </Row>
    );
  }

  return (
    <Row
      title="Two-step verification"
      hint={
        on
          ? `On. Sign-in asks for a code from your authenticator app. ${data.recoveryCodesLeft} recovery code${data.recoveryCodesLeft === 1 ? "" : "s"} left.`
          : "Off. Add a code from an authenticator app (1Password, Google Authenticator, Aegis…) to every sign-in."
      }
      stack
    >
      {!on && !setup && (
        <form
          className="flex flex-col gap-3 sm:max-w-md"
          onSubmit={(e) => {
            e.preventDefault();
            void a.run(async () => {
              setSetup(await api<{ secret: string; uri: string }>("/api/account/2fa", { body: { action: "setup", password } }));
              setPassword("");
            });
          }}
        >
          <Field label="Password (to set up two-step)" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          {a.notice}
          <Button type="submit" variant="primary" busy={a.busy} disabled={!password} className="self-start">
            Set up
          </Button>
        </form>
      )}
      {!on && setup && (
        <form
          className="flex flex-col gap-3 sm:max-w-md"
          onSubmit={(e) => {
            e.preventDefault();
            void a.run(async () => {
              const r = await api<{ recoveryCodes: string[] }>("/api/account/2fa", { body: { action: "enable", code } });
              setCodes(r.recoveryCodes);
              setSetup(null);
              setCode("");
              onChange();
            });
          }}
        >
          <ol className="list-decimal space-y-1 pl-5 text-sm leading-6 text-muted">
            <li>
              On your phone, <a href={setup.uri} className="text-foreground underline underline-offset-4">open this link</a> in your
              authenticator app, or add an account by hand with this key:
            </li>
          </ol>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 rounded-lg border border-border bg-code px-3 py-2 font-mono text-sm break-all">
              {setup.secret.match(/.{1,4}/g)?.join(" ")}
            </code>
            <CopyButton text={setup.secret} label="Copy key" showText className="rounded-full border border-border px-3 py-2 text-sm hover:bg-hover" />
          </div>
          <ol start={2} className="list-decimal pl-5 text-sm leading-6 text-muted">
            <li>Enter the 6-digit code it shows.</li>
          </ol>
          <Field label="Code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" />
          {a.notice}
          <div className="flex gap-2">
            <Button type="submit" variant="primary" busy={a.busy} disabled={code.replace(/\s/g, "").length !== 6}>
              Turn on
            </Button>
            <Button variant="ghost" onClick={() => setSetup(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {on && (
        <div className="flex flex-col gap-3 sm:max-w-md">
          <Field label="Password (to change two-step settings)" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          {a.notice}
          <div className="flex flex-wrap gap-2">
            <Button
              busy={a.busy}
              disabled={!password}
              onClick={() =>
                void a.run(async () => {
                  const r = await api<{ recoveryCodes: string[] }>("/api/account/2fa", { body: { action: "recovery", password } });
                  setPassword("");
                  setCodes(r.recoveryCodes);
                  onChange();
                })
              }
            >
              New recovery codes
            </Button>
            <Button
              variant="danger"
              busy={a.busy}
              disabled={!password}
              onClick={() =>
                void a.run(async () => {
                  await api("/api/account/2fa", { body: { action: "disable", password } });
                  setPassword("");
                  onChange();
                  return "Two-step verification is off. Your other devices were signed out.";
                })
              }
            >
              Turn off
            </Button>
          </div>
        </div>
      )}
    </Row>
  );
}

function Passkeys({ data, onChange }: { data: AccountDetails; onChange: () => void }) {
  const a = useAction();
  const [password, setPassword] = useState("");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<PasskeyInfo | null>(null);
  const [supported, setSupported] = useState(true);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSupported(passkeysSupported());
  }, []);
  // NeuralGTR Desktop: a passkey belongs to the service's web address, so it's added there, in the browser.
  const site = useDesktopAccount().account?.server;
  const list = data.passkeys;
  const close = () => {
    setAdding(false);
    setRemoving(null);
    setPassword("");
  };

  const confirm = (e: FormEvent) => {
    e.preventDefault();
    void a.run(async () => {
      if (removing) {
        await api(`/api/account/passkeys/${encodeURIComponent(removing.id)}`, { method: "DELETE", body: { password } });
        close();
        onChange();
        return `Removed "${removing.name}". Delete it from your device or password manager too.`;
      }
      try {
        const p = await addPasskey(password);
        close();
        onChange();
        return `Added "${p.name}". Next time, choose "Sign in with a passkey".`;
      } catch (err) {
        throw new Error(passkeyError(err));
      }
    });
  };

  return (
    <Row
      title="Passkeys"
      hint={
        list.length
          ? "Sign in with your fingerprint, face or device PIN instead of a password. A passkey sign-in skips the two-step code: it already needs your device and you."
          : "Sign in with your fingerprint, face or device PIN instead of typing a password. Passkeys can't be phished or leaked, since the private key never leaves your device or password manager."
      }
      stack
    >
      {list.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border sm:max-w-md">
          {list.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-3.5 py-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 truncate text-sm font-medium">
                  <KeyGlyph />
                  <span className="truncate">{p.name}</span>
                  {p.synced && <Badge>Synced</Badge>}
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  Added {new Date(p.createdAt).toLocaleDateString()} · {p.lastUsedAt ? `used ${ago(p.lastUsedAt)}` : "not used yet"}
                </p>
              </div>
              <Button
                variant="ghost"
                className="shrink-0"
                onClick={() => {
                  setAdding(false);
                  setRemoving(p);
                }}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!supported && !site && <Notice kind="info">{"This browser can't use passkeys. Try a current Chrome, Safari, Edge or Firefox."}</Notice>}
      {adding || removing ? (
        <form className="flex flex-col gap-3 sm:max-w-md" onSubmit={confirm}>
          <Field
            label={removing ? `Password (to remove "${removing.name}")` : "Password (to add a passkey)"}
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {a.notice}
          <div className="flex gap-2">
            <Button type="submit" variant={removing ? "danger" : "primary"} busy={a.busy} disabled={!password}>
              {removing ? "Remove passkey" : "Continue"}
            </Button>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          {a.notice}
          {site ? (
            <a
              href={`${site}/account`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-10 items-center gap-2 self-start rounded-full border border-border px-4 text-sm hover:bg-hover"
            >
              <KeyGlyph />
              {list.length ? "Add another passkey" : "Add a passkey"} in your browser
            </a>
          ) : supported && (
            <Button variant={list.length ? "secondary" : "primary"} className="self-start" onClick={() => setAdding(true)}>
              <KeyGlyph />
              {list.length ? "Add another passkey" : "Add a passkey"}
            </Button>
          )}
        </>
      )}
    </Row>
  );
}

function Devices({ data, onChange }: { data: AccountDetails; onChange: () => void }) {
  const a = useAction();
  const others = data.sessions.filter((s) => !s.current).length;
  return (
    <>
      <Row
        title="Signed-in devices"
        hint="A session ends after 30 days without use, and 90 days after sign-in at the latest. Sign out any you don't recognise."
        stack
      >
        <div className="flex flex-wrap gap-2">
          <Button
            variant="danger"
            busy={a.busy}
            disabled={!others}
            onClick={() =>
              void a.run(async () => {
                const r = await api<{ count: number }>("/api/account/sessions", { method: "DELETE" });
                onChange();
                return `Signed out ${r.count} device${r.count === 1 ? "" : "s"}.`;
              })
            }
          >
            Sign out all others
          </Button>
          <Button
            busy={a.busy}
            onClick={() =>
              void a.run(async () => {
                if (!window.confirm("Sign out every device, this one too?")) return;
                await api("/api/account/sessions?everywhere=1", { method: "DELETE" });
                clearSyncedLocalData();
                window.location.replace("/login");
              })
            }
          >
            Sign out everywhere
          </Button>
        </div>
      </Row>
      {a.notice}
      <ul className="divide-y divide-border">
        {data.sessions.map((s) => (
          <li key={s.id} className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[15px] font-medium">
                {deviceName(s.userAgent)} {s.admin && <Badge>Admin console</Badge>} {s.current && <Badge tone="strong">This device</Badge>}
              </p>
              <p className="mt-0.5 text-sm text-muted">
                {s.ip || "Unknown IP"} · active {ago(s.lastSeenAt)} · signed in {new Date(s.createdAt).toLocaleDateString()}
                {s.method && ` with ${METHOD_LABELS[s.method] ?? s.method}`}
              </p>
            </div>
            {!s.current && (
              <Button
                className="self-start"
                onClick={() =>
                  void a.run(async () => {
                    await api(`/api/account/sessions/${encodeURIComponent(s.id)}`, { method: "DELETE" });
                    onChange();
                  })
                }
              >
                Sign out
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Activity />
    </>
  );
}

/** What each security event is called on the Account page. */
const EVENT_LABELS: Record<string, string> = {
  "auth.login": "Signed in",
  "auth.login_failed": "Wrong password entered",
  "auth.mfa_failed": "Wrong two-step code entered",
  "auth.passkey_failed": "Passkey sign-in failed",
  "auth.login_blocked": "Sign-in refused",
  "account.signup": "Account created",
  "account.password_change": "Password changed",
  "account.password_reset": "Password set with a reset link",
  "account.email_change": "Email changed",
  "account.2fa_enable": "Two-step verification turned on",
  "account.2fa_disable": "Two-step verification turned off",
  "account.recovery_codes": "New recovery codes made",
  "account.passkey_add": "Passkey added",
  "account.passkey_remove": "Passkey removed",
  "account.session_revoke": "A device was signed out",
  "account.sessions_revoke": "Devices were signed out",
  "admin.user_update": "Account changed by staff",
  "admin.reset_link": "Password reset link made by staff",
  "admin.user_create": "Account created by staff",
};

/** Recent security activity (GET /api/account/activity): sign-ins, failed attempts, new devices, changes. */
function Activity() {
  const [events, setEvents] = useState<SecurityEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ events: SecurityEvent[] }>("/api/account/activity")
      .then((r) => setEvents(r.events))
      .catch((e: Error) => setError(e.message));
  }, []);
  return (
    <>
      <Row
        title="Recent activity"
        hint="Sign-ins, failed attempts and changes to your account. If something here wasn't you, change your password and sign out everywhere."
        stack
      />
      {error && <Notice>{error}</Notice>}
      {!events && !error && <p className="py-4 text-sm text-muted">Loading…</p>}
      {events?.length === 0 && <p className="py-4 text-sm text-muted">Nothing yet.</p>}
      <ul className="divide-y divide-border">
        {events?.map((e) => (
          <li key={e.id} className="flex flex-col gap-0.5 py-3">
            <p className="flex flex-wrap items-center gap-2 text-[15px]">
              {EVENT_LABELS[e.action] ?? e.action}
              {e.newDevice && <Badge tone="strong">New device</Badge>}
              {e.byStaff && <Badge>By staff</Badge>}
            </p>
            <p className="text-sm break-words text-muted">
              {[
                new Date(e.at).toLocaleString(),
                e.device,
                e.method && `with ${METHOD_LABELS[e.method] ?? e.method}`,
                e.ip || null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}

const METHOD_LABELS: Record<string, string> = {
  password: "a password",
  totp: "a two-step code",
  recovery: "a recovery code",
  passkey: "a passkey",
};

function Usage({ data }: { data: AccountDetails }) {
  const u = data.usage;
  return (
    <>
      <p className="mb-5 text-sm leading-5 text-muted">
        Counts only: how many replies you asked for and how many tokens they used. The messages themselves never leave your browser
        except to be answered.
      </p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Today" value={u.today} hint={u.limit === null ? "No daily limit" : `of ${u.limit} per day`} />
        <Stat label="Last 30 days" value={compact(u.days.reduce((s, d) => s + d.requests, 0))} hint="requests" />
        <Stat label="All time" value={compact(u.totals.requests)} hint="requests" />
        <Stat label="Tokens, all time" value={compact(u.totals.promptTokens + u.totals.completionTokens)} hint={`${compact(u.totals.completionTokens)} written by the model`} />
      </div>
      {u.allowance && (u.allowance.window || u.allowance.week) && (
        <div className="mt-6">
          <h3 className="mb-1 text-sm font-medium">Model time</h3>
          <p className="mb-3 text-xs leading-5 text-muted">
            Replies from NeuralGTR&apos;s hosted models use GPU time: longer messages, long chats and Code tasks use more. Models you
            connect with your own key don&apos;t count.
          </p>
          <AllowanceMeters status={u.allowance} />
        </div>
      )}
      {u.limit !== null && (
        <div className="mt-5">
          <div className="h-2 overflow-hidden rounded-full bg-hover">
            <div className="h-full rounded-full bg-foreground" style={{ width: `${Math.min(100, (u.today / Math.max(1, u.limit)) * 100)}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-muted">Resets at midnight UTC.</p>
        </div>
      )}
      <h3 className="mt-8 mb-3 text-sm font-medium">Requests per day</h3>
      <Bars data={u.days.map((d) => ({ day: d.day, value: d.requests }))} label="Requests per day, last 30 days" />
    </>
  );
}

function DataSection({ user }: { user: PublicUser }) {
  const a = useAction();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  return (
    <>
      <Row title="Export account data" hint="Your profile, devices, usage and account activity as JSON. Chats are exported from Settings -> Your data.">
        <a href="/api/account/export" className="rounded-full border border-border px-4 py-2 text-sm hover:bg-hover">
          Download
        </a>
      </Row>
      <Row title="Delete account" hint="Deletes the account, its devices, usage and synced chats, projects and memories for good." stack>
        <form
          className="flex flex-col gap-3 sm:max-w-md"
          onSubmit={(e) => {
            e.preventDefault();
            void a.run(async () => {
              await api("/api/account", { method: "DELETE", body: { password } });
              window.location.replace("/app");
            });
          }}
        >
          <Field label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <Field label={`Type ${user.email} to confirm`} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
          {a.notice}
          <Button type="submit" variant="danger" busy={a.busy} disabled={!password || confirm.trim().toLowerCase() !== user.email} className="self-start">
            Delete my account
          </Button>
        </form>
      </Row>
    </>
  );
}
