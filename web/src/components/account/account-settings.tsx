"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { Group, Row, secondaryBtn } from "@/components/chat/settings-controls";
import { CopyButton } from "@/components/ui/copy-button";
import { useDesktopAccount } from "@/hooks/use-desktop-account";
import { ago, api, ApiError, deviceName } from "@/lib/accounts/client";
import { addPasskey, passkeyError, passkeysSupported } from "@/lib/accounts/passkeys";
import type { AccountSection, GoogleResult } from "@/lib/accounts/settings-link";
import { clearSyncedLocalData } from "@/lib/sync/client";
import type { AccountDetails, PasskeyInfo, PublicUser, SecurityEvent } from "@/lib/accounts/types";
import { PASSWORD_MIN } from "@/lib/accounts/validate";

import { AllowanceMeters } from "./allowance-meters";
import { Avatar, Badge, Bars, Button, Field, GoogleGlyph, KeyGlyph, Notice, Stat } from "./ui";

/** Where a Google round trip comes back to (lib/accounts/settings-link.ts), so the person lands on the row they were using. */
const SECTION_PATHS = {
  profile: "/account?section=profile",
  security: "/account?section=security",
  data: "/account?section=data",
} as const;

/** The signed-in account for Settings' account sections: loaded when one of them first shows, and again after a change. */
export function useAccountDetails(wanted: boolean, onChanged?: () => void) {
  const [data, setData] = useState<AccountDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await api<AccountDetails>("/api/account"));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (wanted) void load();
  }, [wanted, load]);
  // A new name also shows in the sidebar, which has its own copy.
  const changed = useCallback(() => {
    void load();
    onChanged?.();
  }, [load, onChanged]);
  return { data, error, changed };
}
export type AccountDetailsState = ReturnType<typeof useAccountDetails>;

/** Settings' sections about the signed-in account: Profile, Security, Devices and Usage. */
export function AccountSettings({ section, details, google }: { section: AccountSection; details: AccountDetailsState; google: GoogleResult | null }) {
  const t = useTranslations("account.accountPage");
  const { data, error, changed } = details;
  return (
    <>
      <GoogleNotice result={google} />
      {error && <Notice>{error}</Notice>}
      {!data && !error && <p className="text-sm text-muted">{t("loading")}</p>}
      {data && section === "profile" && <Profile user={data.user} mail={data.mail} onChange={changed} />}
      {data && section === "security" && <Security data={data} onChange={changed} />}
      {data && section === "devices" && <Devices data={data} onChange={changed} />}
      {data && section === "usage" && <Usage data={data} />}
    </>
  );
}

/** What a Google round trip did, said once on the section it came back to. */
export function GoogleNotice({ result }: { result: GoogleResult | null }) {
  const t = useTranslations("account.accountPage");
  if (!result) return null;
  return <Notice kind="ok">{result === "linked" ? t("googleLinked") : result === "unlinked" ? t("googleUnlinked") : t("googleConfirmed")}</Notice>;
}

/**
 * An account action's busy state and its message. With `confirmNext` (a change that an account with no password
 * confirms with a fresh Google sign-in), a 403 from the server also shows that confirmation, right under the error:
 * only once the user is making the change, never before.
 */
function useAction(confirmNext?: string) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string; confirm?: boolean } | null>(null);
  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setMsg(null);
    try {
      const text = await fn();
      if (text) setMsg({ kind: "ok", text });
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : String(e), confirm: !!confirmNext && e instanceof ApiError && e.status === 403 });
    } finally {
      setBusy(false);
    }
  };
  const notice = msg && (
    <>
      <Notice kind={msg.kind}>{msg.text}</Notice>
      {msg.confirm && confirmNext && <ConfirmGoogle next={confirmNext} />}
    </>
  );
  return { busy, run, notice };
}

/** A passwordless account confirms its owner with a fresh Google sign-in, which marks the session for 5 minutes. */
function ConfirmGoogle({ next }: { next: string }) {
  const t = useTranslations("account.accountPage");
  const a = useAction();
  const site = useDesktopAccount().account?.server;
  // NeuralGTR Desktop: the round trip has to happen in the browser's own session, so the change is made there.
  if (site) {
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-border px-3.5 py-3">
        <p className="text-sm leading-5 text-muted">{t("confirmInYourBrowserHint")}</p>
        <a
          href={`${site}${next}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-10 items-center gap-2 self-start rounded-full border border-border px-4 text-sm hover:bg-hover"
        >
          <GoogleGlyph />
          {t("confirmInYourBrowser")}
        </a>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border px-3.5 py-3">
      <p className="text-sm leading-5 text-muted">{t("confirmWithGoogleHint")}</p>
      {a.notice}
      <Button
        className="self-start"
        busy={a.busy}
        onClick={() =>
          void a.run(async () => {
            const r = await api<{ url: string }>("/api/account/google", { body: { action: "reauth", next } });
            window.location.href = r.url;
          })
        }
      >
        <GoogleGlyph />
        {t("confirmWithGoogle")}
      </Button>
    </div>
  );
}

/** The Google row in Settings → Security: connect it, or disconnect it. */
function Google({ data, onChange }: { data: AccountDetails; onChange: () => void }) {
  const t = useTranslations("account.accountPage");
  const a = useAction(SECTION_PATHS.security);
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"connect" | "disconnect" | null>(null);
  const site = useDesktopAccount().account?.server;
  const link = data.googleLink;
  const passwordless = !data.user.hasPassword;
  const close = () => {
    setMode(null);
    setPassword("");
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void a.run(async () => {
      if (mode === "connect") {
        const r = await api<{ url: string }>("/api/account/google", {
          body: { action: "link", password, next: SECTION_PATHS.security },
        });
        window.location.href = r.url;
        return;
      }
      await api("/api/account/google", { method: "DELETE", body: { password } });
      close();
      onChange();
      return t("googleUnlinked");
    });
  };

  return (
    <Row title={t("google")} hint={link ? t("googleConnected", { email: link.email }) : t("googleHint")} stack>
      {a.notice}
      {link ? (
        site ? (
          // NeuralGTR Desktop: the round trip belongs to the browser's session, so it's managed on the service's site.
          <a
            href={`${site}/account?section=security`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-10 items-center gap-2 self-start rounded-full border border-border px-4 text-sm hover:bg-hover"
          >
            <GoogleGlyph />
            {t("manageGoogleInYourBrowser")}
          </a>
        ) : passwordless ? (
          <Notice kind="info">{t("setPasswordToDisconnect")}</Notice>
        ) : mode === "disconnect" ? (
          <form className="flex flex-col gap-3 sm:max-w-md" onSubmit={submit}>
            <Field label={t("passwordToDisconnect")} type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
            <div className="flex gap-2">
              <Button type="submit" variant="danger" busy={a.busy} disabled={!passwordless && !password}>
                {t("disconnectGoogle")}
              </Button>
              <Button variant="ghost" onClick={close}>
                {t("cancel")}
              </Button>
            </div>
          </form>
        ) : (
          <Button variant="secondary" className="self-start" onClick={() => setMode("disconnect")}>
            {t("disconnectGoogle")}
          </Button>
        )
      ) : passwordless ? (
        <Notice kind="info">{t("setPasswordFirst")}</Notice>
      ) : site ? (
        <a
          href={`${site}/account?section=security`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-10 items-center gap-2 self-start rounded-full border border-border px-4 text-sm hover:bg-hover"
        >
          <GoogleGlyph />
          {t("connectGoogleInYourBrowser")}
        </a>
      ) : mode === "connect" ? (
        <form className="flex flex-col gap-3 sm:max-w-md" onSubmit={submit}>
          <Field label={t("passwordToConnect")} type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          <div className="flex gap-2">
            <Button type="submit" variant="primary" busy={a.busy} disabled={!password}>
              {t("connectGoogle")}
            </Button>
            <Button variant="ghost" onClick={close}>
              {t("cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <Button variant="secondary" className="self-start" onClick={() => setMode("connect")}>
          <GoogleGlyph />
          {t("connectGoogle")}
        </Button>
      )}
    </Row>
  );
}

function Profile({ user, mail, onChange }: { user: PublicUser; mail: boolean; onChange: () => void }) {
  const t = useTranslations("account.accountPage");
  const format = useFormatter();
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [password, setPassword] = useState("");
  const nameAction = useAction();
  const emailAction = useAction();
  const confirmAction = useAction();
  return (
    <Group>
      <Row title={t("you")} hint={t("memberSince", { value: format.dateTime(new Date(user.createdAt), "short") })}>
        <div className="flex items-center gap-3">
          <Avatar id={user.id} size={40} />
          <div className="flex flex-wrap gap-1.5">
            {user.role === "admin" && <Badge tone="strong">{t("admin")}</Badge>}
            {user.twoFactor && <Badge>{t("n2faOn")}</Badge>}
            {user.passkeys > 0 && <Badge>{t("passkey")}</Badge>}
            {user.google && <Badge>{t("google")}</Badge>}
          </div>
        </div>
      </Row>
      <Row title={t("displayName")} hint={t("howNeuralgtrGreetsYou")} stack>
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
          <Field label={t("name")} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" />
          {nameAction.notice}
          <Button type="submit" variant="primary" busy={nameAction.busy} disabled={name === user.name} className="self-start">
            {t("saveName")}
          </Button>
        </form>
      </Row>
      <Row title={t("email")} hint={t("youSignInWith")} stack>
        <form
          className="flex flex-col gap-3 sm:max-w-md"
          onSubmit={(e) => {
            e.preventDefault();
            void emailAction.run(async () => {
              await api("/api/account/email", { body: { email, password } });
              setPassword("");
              onChange();
              return t("emailChanged", { confirm: mail ? "yes" : "no" });
            });
          }}
        >
          {mail && !user.emailVerified && (
            <div className="flex flex-col gap-2 rounded-lg border border-border px-3.5 py-3">
              <p className="text-sm leading-5 text-muted">{t("emailNotConfirmed", { email: user.email })}</p>
              {confirmAction.notice}
              <Button
                busy={confirmAction.busy}
                onClick={() =>
                  void confirmAction.run(async () => {
                    const r = await api<{ confirmed: boolean }>("/api/account/email/confirm", { body: {} });
                    if (r.confirmed) onChange();
                    return t("confirmLinkSent", { email: user.email });
                  })
                }
                className="self-start"
              >
                {t("sendConfirmLink")}
              </Button>
            </div>
          )}
          <Field label={t("email")} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          {email.trim().toLowerCase() !== user.email && user.hasPassword && (
            <Field label={t("currentPassword")} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          )}
          {email.trim().toLowerCase() !== user.email && !user.hasPassword && <ConfirmGoogle next={SECTION_PATHS.profile} />}
          {emailAction.notice}
          <Button
            type="submit"
            variant="primary"
            busy={emailAction.busy}
            disabled={email.trim().toLowerCase() === user.email || (user.hasPassword && !password)}
            className="self-start"
          >
            {t("changeEmail")}
          </Button>
        </form>
      </Row>
    </Group>
  );
}

function Security({ data, onChange }: { data: AccountDetails; onChange: () => void }) {
  const t = useTranslations("account.accountPage");
  const pw = useAction(SECTION_PATHS.security);
  const [pwForm, setPwForm] = useState({ current: "", next: "", confirm: "" });
  const changePassword = (e: FormEvent) => {
    e.preventDefault();
    void pw.run(async () => {
      if (pwForm.next !== pwForm.confirm) throw new Error(t("passwordsDontMatch"));
      await api("/api/account/password", { body: { current: pwForm.current, next: pwForm.next } });
      setPwForm({ current: "", next: "", confirm: "" });
      onChange();
      return t("passwordChanged");
    });
  };
  return (
    <Group>
      <Google data={data} onChange={onChange} />
      <Passkeys data={data} onChange={onChange} />
      <Row
        title={t("password")}
        hint={data.passwordChangedAt ? t("lastChangedChangingIt", { ago: ago(data.passwordChangedAt) }) : t("notSetYet")}
        stack
      >
        <form className="flex flex-col gap-3 sm:max-w-md" onSubmit={changePassword}>
          {data.user.hasPassword && (
            <Field label={t("currentPassword")} type="password" autoComplete="current-password" value={pwForm.current} onChange={(e) => setPwForm({ ...pwForm, current: e.target.value })} />
          )}
          <Field
            label={t("newPassword")}
            type="password"
            autoComplete="new-password"
            value={pwForm.next}
            onChange={(e) => setPwForm({ ...pwForm, next: e.target.value })}
            hint={t("atLeastCharacters", { passwordMin: PASSWORD_MIN })}
          />
          <Field label={t("confirmNewPassword")} type="password" autoComplete="new-password" value={pwForm.confirm} onChange={(e) => setPwForm({ ...pwForm, confirm: e.target.value })} />
          {pw.notice}
          <Button type="submit" variant="primary" busy={pw.busy} disabled={!((!data.user.hasPassword || pwForm.current) && pwForm.next)} className="self-start">
            {t("changePassword")}
          </Button>
        </form>
      </Row>
      <TwoFactor data={data} onChange={onChange} />
    </Group>
  );
}

function TwoFactor({ data, onChange }: { data: AccountDetails; onChange: () => void }) {
  const t = useTranslations("account.accountPage");
  const a = useAction(SECTION_PATHS.security);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const on = data.user.twoFactor;
  const passwordless = !data.user.hasPassword;

  if (codes) {
    return (
      <Row title={t("saveYourRecoveryCodes")} hint={t("eachWorksOnceIf")} stack>
        <pre className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg border border-border bg-code px-4 py-3 font-mono text-sm sm:max-w-md">
          {codes.map((c) => (
            <span key={c}>{c}</span>
          ))}
        </pre>
        <div className="flex gap-2">
          <CopyButton text={codes.join("\n")} label={t("copyCodes")} showText className="rounded-full border border-border px-3 py-2 text-sm hover:bg-hover" />
          <Button variant="primary" onClick={() => setCodes(null)}>
            {t("iSavedThem")}
          </Button>
        </div>
      </Row>
    );
  }

  return (
    <Row
      title={t("twoStepVerification")}
      hint={
        on
          ? t("onSignInAsks", { recoveryCodesLeft: data.recoveryCodesLeft })
          : t("offAddACode")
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
          {!passwordless && (
            <Field label={t("passwordToSetUp")} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          )}
          {a.notice}
          <Button type="submit" variant="primary" busy={a.busy} disabled={!passwordless && !password} className="self-start">
            {t("setUp")}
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
              {t.rich("onYourPhoneOpen", { link: (chunks) => <a href={setup.uri} className="text-foreground underline underline-offset-4">{chunks}</a> })}
            </li>
          </ol>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 rounded-lg border border-border bg-code px-3 py-2 font-mono text-sm break-all">
              {setup.secret.match(/.{1,4}/g)?.join(" ")}
            </code>
            <CopyButton text={setup.secret} label={t("copyKey")} showText className="rounded-full border border-border px-3 py-2 text-sm hover:bg-hover" />
          </div>
          <ol start={2} className="list-decimal pl-5 text-sm leading-6 text-muted">
            <li>{t("enterThe6Digit")}</li>
          </ol>
          <Field label={t("code")} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" />
          {a.notice}
          <div className="flex gap-2">
            <Button type="submit" variant="primary" busy={a.busy} disabled={code.replace(/\s/g, "").length !== 6}>
              {t("turnOn")}
            </Button>
            <Button variant="ghost" onClick={() => setSetup(null)}>
              {t("cancel")}
            </Button>
          </div>
        </form>
      )}
      {on && (
        <div className="flex flex-col gap-3 sm:max-w-md">
          {!passwordless && (
            <Field label={t("passwordToChangeTwo")} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          )}
          {a.notice}
          <div className="flex flex-wrap gap-2">
            <Button
              busy={a.busy}
              disabled={!passwordless && !password}
              onClick={() =>
                void a.run(async () => {
                  const r = await api<{ recoveryCodes: string[] }>("/api/account/2fa", { body: { action: "recovery", password } });
                  setPassword("");
                  setCodes(r.recoveryCodes);
                  onChange();
                })
              }
            >
              {t("newRecoveryCodes")}
            </Button>
            <Button
              variant="danger"
              busy={a.busy}
              disabled={!passwordless && !password}
              onClick={() =>
                void a.run(async () => {
                  await api("/api/account/2fa", { body: { action: "disable", password } });
                  setPassword("");
                  onChange();
                  return t("twoStepOff");
                })
              }
            >
              {t("turnOff")}
            </Button>
          </div>
        </div>
      )}
    </Row>
  );
}

function Passkeys({ data, onChange }: { data: AccountDetails; onChange: () => void }) {
  const t = useTranslations("account.accountPage");
  const format = useFormatter();
  const a = useAction(SECTION_PATHS.security);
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
  const passwordless = !data.user.hasPassword;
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
        return t("passkeyRemoved", { name: removing.name });
      }
      try {
        const p = await addPasskey(password);
        close();
        onChange();
        return t("passkeyAdded", { name: p.name });
      } catch (err) {
        throw new Error(passkeyError(err));
      }
    });
  };

  return (
    <Row
      title={t("passkeys")}
      hint={
        list.length
          ? t("signInWithYour")
          : t("signInWithYour2")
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
                  {p.synced && <Badge>{t("synced")}</Badge>}
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  {t("added", { value: format.dateTime(new Date(p.createdAt), "short") })} {p.lastUsedAt ? t("used", { ago: ago(p.lastUsedAt) }) : t("notUsedYet")}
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
                {t("remove")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!supported && !site && <Notice kind="info">{t("thisBrowserCanT")}</Notice>}
      {adding || removing ? (
        <form className="flex flex-col gap-3 sm:max-w-md" onSubmit={confirm}>
          {!passwordless && (
            <Field
              label={removing ? t("passwordToRemove", { name: removing.name }) : t("passwordToAddA")}
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
          {a.notice}
          <div className="flex gap-2">
            <Button type="submit" variant={removing ? "danger" : "primary"} busy={a.busy} disabled={!passwordless && !password}>
              {removing ? t("removePasskey") : t("continue")}
            </Button>
            <Button variant="ghost" onClick={close}>
              {t("cancel")}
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
              {list.length ? t("addAnotherPasskey") : t("addAPasskey")} {t("inYourBrowser")}
            </a>
          ) : supported && (
            <Button variant={list.length ? "secondary" : "primary"} className="self-start" onClick={() => setAdding(true)}>
              <KeyGlyph />
              {list.length ? t("addAnotherPasskey") : t("addAPasskey")}
            </Button>
          )}
        </>
      )}
    </Row>
  );
}

function Devices({ data, onChange }: { data: AccountDetails; onChange: () => void }) {
  const t = useTranslations("account.accountPage");
  const format = useFormatter();
  const methodLabels: Record<string, string> = { password: t("methods.password"), totp: t("methods.totp"), recovery: t("methods.recovery"), passkey: t("methods.passkey"), google: t("methods.google") };
  const a = useAction();
  const others = data.sessions.filter((s) => !s.current).length;
  return (
    <>
      <Group>
        <Row
          title={t("signedInDevices")}
          hint={t("aSessionEndsAfter")}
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
                  return t("signedOutDevices", { count: r.count });
                })
              }
            >
              {t("signOutAllOthers")}
            </Button>
            <Button
              busy={a.busy}
              onClick={() =>
                void a.run(async () => {
                  if (!window.confirm(t("confirmSignOutEverywhere"))) return;
                  await api("/api/account/sessions?everywhere=1", { method: "DELETE" });
                  clearSyncedLocalData();
                  window.location.replace("/login");
                })
              }
            >
              {t("signOutEverywhere")}
            </Button>
          </div>
        </Row>
        {a.notice && <div className="pt-4">{a.notice}</div>}
        <ul className="divide-y divide-border">
          {data.sessions.map((s) => (
            <li key={s.id} className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-[15px] font-medium">
                  {deviceName(s.userAgent)} {s.admin && <Badge>{t("adminConsole")}</Badge>} {s.current && <Badge tone="strong">{t("thisDevice")}</Badge>}
                </p>
                <p className="mt-0.5 text-sm text-muted">
                  {s.ip || t("unknownIp")} {t("activeSignedIn", { ago: ago(s.lastSeenAt), value: format.dateTime(new Date(s.createdAt), "short") })}
                  {s.method && t("with", { value: methodLabels[s.method] ?? s.method })}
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
                  {t("signOut")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Group>
      <Activity />
    </>
  );
}

/** Recent security activity (GET /api/account/activity): sign-ins, failed attempts, new devices, changes. */
function Activity() {
  const t = useTranslations("account.accountPage");
  const format = useFormatter();
  // What each security event and sign-in method is called here.
  const eventLabels: Record<string, string> = {
    "auth.login": t("events.authLogin"),
    "auth.login_failed": t("events.authLoginFailed"),
    "auth.mfa_failed": t("events.authMfaFailed"),
    "auth.passkey_failed": t("events.authPasskeyFailed"),
    "auth.login_blocked": t("events.authLoginBlocked"),
    "account.signup": t("events.accountSignup"),
    "account.password_change": t("events.accountPasswordChange"),
    "account.password_reset": t("events.accountPasswordReset"),
    "account.email_change": t("events.accountEmailChange"),
    "account.email_confirm": t("events.accountEmailConfirm"),
    "account.2fa_enable": t("events.account2faEnable"),
    "account.2fa_disable": t("events.account2faDisable"),
    "account.recovery_codes": t("events.accountRecoveryCodes"),
    "account.passkey_add": t("events.accountPasskeyAdd"),
    "account.passkey_remove": t("events.accountPasskeyRemove"),
    "account.google_link": t("events.accountGoogleLink"),
    "account.google_unlink": t("events.accountGoogleUnlink"),
    "account.session_revoke": t("events.accountSessionRevoke"),
    "account.sessions_revoke": t("events.accountSessionsRevoke"),
    "admin.user_update": t("events.adminUserUpdate"),
    "admin.reset_link": t("events.adminResetLink"),
    "admin.user_create": t("events.adminUserCreate"),
  };
  const methodLabels: Record<string, string> = { password: t("methods.password"), totp: t("methods.totp"), recovery: t("methods.recovery"), passkey: t("methods.passkey"), google: t("methods.google") };
  const [events, setEvents] = useState<SecurityEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ events: SecurityEvent[] }>("/api/account/activity")
      .then((r) => setEvents(r.events))
      .catch((e: Error) => setError(e.message));
  }, []);
  return (
    <Group title={t("recentActivity")} hint={t("signInsFailedAttempts")}>
      {error && (
        <div className="py-4">
          <Notice>{error}</Notice>
        </div>
      )}
      {!events && !error && <p className="py-4 text-sm text-muted">{t("loading")}</p>}
      {events?.length === 0 && <p className="py-4 text-sm text-muted">{t("nothingYet")}</p>}
      <ul className="divide-y divide-border">
        {events?.map((e) => (
          <li key={e.id} className="flex flex-col gap-0.5 py-3">
            <p className="flex flex-wrap items-center gap-2 text-[15px]">
              {eventLabels[e.action] ?? e.action}
              {e.newDevice && <Badge tone="strong">{t("newDevice")}</Badge>}
              {e.byStaff && <Badge>{t("byStaff")}</Badge>}
            </p>
            <p className="text-sm break-words text-muted">
              {t("activityDetails", {
                when: format.dateTime(new Date(e.at), "full"),
                device: e.device || "none",
                method: e.method ? (methodLabels[e.method] ?? e.method) : "none",
                ip: e.ip || "none",
              })}
            </p>
          </li>
        ))}
      </ul>
    </Group>
  );
}

function Usage({ data }: { data: AccountDetails }) {
  const format = useFormatter();
  const t = useTranslations("account.accountPage");
  const u = data.usage;
  return (
    <div>
      <p className="mb-5 text-sm leading-5 text-muted">
        {t("countsOnlyHowMany")}
      </p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("today")} value={u.today} hint={u.limit === null ? t("noDailyLimit") : t("ofPerDay", { limit: u.limit })} />
        <Stat label={t("last30Days")} value={format.number(u.days.reduce((s, d) => s + d.requests, 0), "compact")} hint={t("requests")} />
        <Stat label={t("allTime")} value={format.number(u.totals.requests, "compact")} hint={t("requests")} />
        <Stat label={t("tokensAllTime")} value={format.number(u.totals.promptTokens + u.totals.completionTokens, "compact")} hint={t("writtenByTheModel", { compact: format.number(u.totals.completionTokens, "compact") })} />
      </div>
      {u.allowance && (u.allowance.window || u.allowance.week) && (
        <div className="mt-6">
          <h3 className="mb-1 text-sm font-medium">{t("modelTime")}</h3>
          <p className="mb-3 text-xs leading-5 text-muted">
            {t("repliesFromNeuralgtrS")}
          </p>
          <AllowanceMeters status={u.allowance} />
        </div>
      )}
      {u.limit !== null && (
        <div className="mt-5">
          <div className="h-2 overflow-hidden rounded-full bg-hover">
            <div className="h-full rounded-full bg-foreground" style={{ width: `${Math.min(100, (u.today / Math.max(1, u.limit)) * 100)}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-muted">{t("resetsAtMidnightUtc")}</p>
        </div>
      )}
      <h3 className="mt-8 mb-3 text-sm font-medium">{t("requestsPerDay")}</h3>
      <Bars data={u.days.map((d) => ({ day: d.day, value: d.requests }))} label={t("requestsPerDayLast")} />
    </div>
  );
}

/** Settings → Your data: the account's own export, beside the chats'. */
export function ExportAccountRow() {
  const t = useTranslations("account.accountPage");
  return (
    <Row title={t("exportAccountData")} hint={t("yourProfileDevicesUsage")}>
      <a href="/api/account/export" className={secondaryBtn}>
        {t("download")}
      </a>
    </Row>
  );
}

/** Settings → Your data: deleting the account, with the password (or a fresh Google sign-in) and its email typed out. */
export function DeleteAccountRow({ user }: { user: PublicUser }) {
  const t = useTranslations("account.accountPage");
  const a = useAction(SECTION_PATHS.data);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const passwordless = !user.hasPassword;
  return (
    <Row title={t("deleteAccount")} hint={t("deletesTheAccountIts")} stack>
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
        {!passwordless && (
          <Field label={t("password")} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        )}
        <Field label={t("typeToConfirm", { email: user.email })} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
        {a.notice}
        <Button type="submit" variant="danger" busy={a.busy} disabled={(!passwordless && !password) || confirm.trim().toLowerCase() !== user.email} className="self-start">
          {t("deleteMyAccount")}
        </Button>
      </form>
    </Row>
  );
}
