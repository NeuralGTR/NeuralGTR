"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";

import { Avatar, Badge, Bars, Button, Field, Notice, PageHeader, Row, SectionNav, Stat, inputClass } from "@/components/account/ui";
import { CopyButton } from "@/components/ui/copy-button";
import { FileIcon, FlagIcon, MonitorIcon, PlusIcon, SearchIcon, SettingsIcon, SparkleIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { ago, api, compact, deviceName } from "@/lib/accounts/client";
import type {
  AdminSettings,
  AdminStats,
  AdminUserDetail,
  AdminUserRow,
  AuditEntry,
  Invite,
  Page,
  PublicUser,
  SessionInfo,
} from "@/lib/accounts/types";
import { REPORT_REASONS, type Report, type ReportAction } from "@/lib/sharing/types";

type SectionId = "overview" | "users" | "reports" | "invites" | "audit" | "settings";

const SECTIONS: { id: SectionId; label: string; icon: ReactNode }[] = [
  { id: "overview", label: "Overview", icon: <SparkleIcon size={17} /> },
  { id: "users", label: "Users", icon: <MonitorIcon size={17} /> },
  { id: "reports", label: "Reports", icon: <FlagIcon size={17} /> },
  { id: "invites", label: "Invites", icon: <PlusIcon size={17} /> },
  { id: "audit", label: "Audit log", icon: <FileIcon size={17} /> },
  { id: "settings", label: "Settings", icon: <SettingsIcon size={17} /> },
];

const copyBtn = "rounded-full border border-border px-3 py-2 text-sm hover:bg-hover";
const select = "rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-muted";

/**
 * /admin: the operator's view of the server (docs/accounts.md#admin-panel). Accounts, usage
 * counts, reports about shared chats, invites, site settings and the audit log. Private chats are not
 * here: they never reach the server. Shared chats are seen only through what someone reported.
 */
/** The product's address for links people open (reset, invites, account): set from the session on load. */
let productOrigin = "";
const productUrl = (path: string) => `${productOrigin || (typeof window === "undefined" ? "" : window.location.origin)}${path}`;

export function AdminApp() {
  const [me, setMe] = useState<PublicUser | null | undefined>(undefined);
  const [section, setSection] = useState<SectionId>(() => {
    const h = typeof window === "undefined" ? "" : window.location.hash.slice(1);
    return (SECTIONS.some((s) => s.id === h) ? h : "overview") as SectionId;
  });
  const [openUser, setOpenUser] = useState<string | null>(null);

  useEffect(() => {
    api<SessionInfo>("/api/auth/session")
      .then((s) => {
        if (!s.user) window.location.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
        productOrigin = s.appUrl ?? "";
        setMe(s.user);
      })
      .catch(() => setMe(null));
  }, []);

  const go = (id: SectionId) => {
    setSection(id);
    window.history.replaceState(null, "", `#${id}`);
  };

  if (me === undefined) return <div className="h-dvh bg-background" />;
  if (!me || me.role !== "admin") {
    return (
      <div className="flex h-dvh flex-col bg-background text-foreground">
        <PageHeader title="Admin" back={productUrl("/")} />
        <main className="mx-auto w-full max-w-lg px-5 py-12">
          <h2 className="text-2xl font-semibold tracking-tight">Admins only</h2>
          <p className="mt-2 text-sm text-muted">This account can&apos;t open the admin panel.</p>
        </main>
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <PageHeader
        title="Admin"
        back={productUrl("/")}
        right={
          <a href={productUrl("/account")} className="flex items-center gap-2 rounded-full px-2 py-1 text-sm text-muted hover:bg-hover hover:text-foreground">
            <Avatar name={me.name} email={me.email} size={26} />
            <span className="max-sm:hidden">{me.email}</span>
          </a>
        }
      />
      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col md:flex-row">
        <SectionNav sections={SECTIONS} value={section} onChange={go} label="Admin sections" />
        <main className="min-h-0 flex-1 overflow-y-auto px-5 pb-12 sm:px-8 md:pt-6">
          <h2 className="mt-6 mb-4 text-2xl font-semibold tracking-tight md:mt-1">{SECTIONS.find((s) => s.id === section)!.label}</h2>
          {section === "overview" && <Overview onOpenUser={setOpenUser} />}
          {section === "users" && <Users onOpenUser={setOpenUser} />}
          {section === "reports" && <Reports />}
          {section === "invites" && <Invites />}
          {section === "audit" && <Audit onOpenUser={setOpenUser} />}
          {section === "settings" && <SettingsSection />}
        </main>
      </div>
      {openUser && <UserPanel id={openUser} meId={me.id} onClose={() => setOpenUser(null)} />}
    </div>
  );
}

/** Loads `path`, with a reload function and the error, if any. */
function useData<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setData(await api<T>(path));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [path]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);
  return { data, error, reload };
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
  return { busy, run, notice: msg && <Notice kind={msg.kind}>{msg.text}</Notice> };
}

// ---------------------------------------------------------------- overview

function Overview({ onOpenUser }: { onOpenUser: (id: string) => void }) {
  const { data: s, error } = useData<AdminStats>("/api/admin/stats");
  if (error) return <Notice>{error}</Notice>;
  if (!s) return <p className="text-sm text-muted">Loading…</p>;
  return (
    <div className="flex flex-col gap-8">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Accounts" value={compact(s.users.total)} hint={`${s.users.new7d} new this week`} />
        <Stat label="Active today" value={compact(s.active.day)} hint={`${s.active.week} this week · ${s.active.month} this month`} />
        <Stat label="Requests today" value={compact(s.requests.today)} hint={`${compact(s.requests.week)} in 7 days`} />
        <Stat label="Tokens, 30 days" value={compact(s.tokens.month)} hint={`${compact(s.requests.month)} requests`} />
        <Stat label="Signed-in devices" value={compact(s.sessions)} />
        <Stat label="Admins" value={s.users.admins} />
        <Stat label="Two-step on" value={s.users.twoFactor} hint={s.users.total ? `${Math.round((s.users.twoFactor / s.users.total) * 100)}% of accounts` : undefined} />
        <Stat label="Suspended" value={s.users.suspended} />
        <Stat label="Shared chats" value={compact(s.shared.chats)} />
        <Stat label="Open reports" value={s.shared.openReports} hint={s.shared.openReports ? "See Reports" : undefined} />
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <section>
          <h3 className="mb-3 text-sm font-medium">Requests per day</h3>
          <Bars data={s.daily.map((d) => ({ day: d.day, value: d.requests }))} label="Requests per day, last 30 days" />
        </section>
        <section>
          <h3 className="mb-3 text-sm font-medium">Active accounts per day</h3>
          <Bars data={s.daily.map((d) => ({ day: d.day, value: d.activeUsers }))} label="Active accounts per day, last 30 days" />
        </section>
        <section>
          <h3 className="mb-3 text-sm font-medium">Tokens per day</h3>
          <Bars data={s.daily.map((d) => ({ day: d.day, value: d.tokens }))} label="Tokens per day, last 30 days" />
        </section>
        <section>
          <h3 className="mb-3 text-sm font-medium">Sign-ups per day</h3>
          <Bars data={s.daily.map((d) => ({ day: d.day, value: d.signups }))} label="Sign-ups per day, last 30 days" />
        </section>
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <section>
          <h3 className="mb-2 text-sm font-medium">Models, 30 days</h3>
          {s.models.length === 0 ? (
            <p className="text-sm text-muted">No requests yet.</p>
          ) : (
            <Table head={["Model", "Requests", "Tokens"]}>
              {s.models.map((m) => (
                <tr key={m.model}>
                  <td className="py-2 pr-3 font-mono text-[13px]">{m.model || "(none)"}</td>
                  <td className="py-2 pr-3 tabular-nums">{compact(m.requests)}</td>
                  <td className="py-2 tabular-nums">{compact(m.tokens)}</td>
                </tr>
              ))}
            </Table>
          )}
        </section>
        <section>
          <h3 className="mb-2 text-sm font-medium">Most active, 7 days</h3>
          {s.topUsers.length === 0 ? (
            <p className="text-sm text-muted">No requests yet.</p>
          ) : (
            <Table head={["Account", "Requests", "Tokens"]}>
              {s.topUsers.map((u) => (
                <tr key={u.id} onClick={() => onOpenUser(u.id)} className="cursor-pointer hover:bg-hover">
                  <td className="max-w-0 truncate py-2 pr-3">{u.email}</td>
                  <td className="py-2 pr-3 tabular-nums">{compact(u.requests)}</td>
                  <td className="py-2 tabular-nums">{compact(u.tokens)}</td>
                </tr>
              ))}
            </Table>
          )}
        </section>
      </div>
    </div>
  );
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full table-fixed text-left text-sm">
        <thead className="border-b border-border text-xs text-muted">
          <tr>
            {head.map((h, i) => (
              <th key={h} className={`py-2 font-medium ${i === 0 ? "w-1/2 pr-3" : "pr-3"}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">{children}</tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- users

function Users({ onOpenUser }: { onOpenUser: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const params = new URLSearchParams({ q: query, role, status, sort, page: String(page) });
  const { data, error, reload } = useData<Page<AdminUserRow>>(`/api/admin/users?${params}`);

  // Search as you type, a moment after the last key.
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q);
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <SearchIcon size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search email, name or id" aria-label="Search accounts" className={`${inputClass} py-2 pl-9`} />
        </div>
        <select aria-label="Role" value={role} onChange={(e) => (setRole(e.target.value), setPage(1))} className={select}>
          <option value="">All roles</option>
          <option value="admin">Admins</option>
          <option value="user">Users</option>
        </select>
        <select aria-label="Status" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} className={select}>
          <option value="">Any status</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="2fa">Two-step on</option>
        </select>
        <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)} className={select}>
          <option value="newest">Newest</option>
          <option value="oldest">Oldest</option>
          <option value="active">Recently active</option>
          <option value="usage">Most requests</option>
          <option value="email">Email A-Z</option>
        </select>
        <Button variant="primary" onClick={() => setAdding(true)}>
          <PlusIcon size={15} /> Add account
        </Button>
      </div>
      {error && <Notice>{error}</Notice>}
      {data && (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-border text-xs text-muted">
                <tr>
                  <th className="py-2 pr-3 font-medium">Account</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Today</th>
                  <th className="py-2 pr-3 font-medium">Total</th>
                  <th className="py-2 pr-3 font-medium">Last active</th>
                  <th className="py-2 font-medium">Joined</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.items.map((u) => (
                  <tr key={u.id} onClick={() => onOpenUser(u.id)} className="cursor-pointer hover:bg-hover">
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2.5">
                        <Avatar name={u.name} email={u.email} size={28} />
                        <div className="min-w-0">
                          <p className="truncate font-medium">{u.name || u.email}</p>
                          {u.name && <p className="truncate text-xs text-muted">{u.email}</p>}
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="flex flex-wrap gap-1">
                        {u.role === "admin" && <Badge tone="strong">Admin</Badge>}
                        {u.status === "suspended" && <Badge tone="danger">Suspended</Badge>}
                        {u.twoFactor && <Badge>2FA</Badge>}
{u.passkeys > 0 && <Badge>Passkey</Badge>}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums">
                      {u.requestsToday}
                      {u.dailyLimit !== null && <span className="text-muted"> / {u.dailyLimit}</span>}
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums">{compact(u.requestsTotal)}</td>
                    <td className="py-2.5 pr-3 text-muted">{ago(u.lastSeenAt)}</td>
                    <td className="py-2.5 text-muted">{new Date(u.createdAt).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.items.length === 0 && <p className="py-6 text-center text-sm text-muted">No accounts match.</p>}
          </div>
          <div className="mt-4 flex items-center justify-between text-sm text-muted">
            <span>
              {data.total} account{data.total === 1 ? "" : "s"}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <span className="tabular-nums">
                {page} / {pages}
              </span>
              <Button variant="ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          </div>
        </>
      )}
      <AddUserDialog
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={() => void reload()}
      />
    </>
  );
}

function resetLink(token: string) {
  return productUrl(`/login?reset=${encodeURIComponent(token)}`);
}

function AddUserDialog({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: () => void }) {
  const a = useAction();
  const [form, setForm] = useState({ email: "", name: "", role: "user" });
  const [link, setLink] = useState<string | null>(null);
  const close = () => {
    setForm({ email: "", name: "", role: "user" });
    setLink(null);
    onClose();
  };
  return (
    <Modal open={open} onClose={close} title="Add account" className="w-[min(92vw,440px)]">
      {link ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm leading-5 text-muted">
            Account created. Send this one-time link to the person so they can set their password (valid 24 hours).
          </p>
          <code className="rounded-lg border border-border bg-code px-3 py-2 font-mono text-xs break-all">{link}</code>
          <div className="flex gap-2">
            <CopyButton text={link} label="Copy link" showText className={copyBtn} />
            <Button variant="primary" onClick={close}>
              Done
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void a.run(async () => {
              const r = await api<{ resetToken?: string }>("/api/admin/users", { body: { ...form, password: "" } });
              if (r.resetToken) setLink(resetLink(r.resetToken));
              onAdded();
            });
          }}
        >
          <Field label="Email" type="email" required data-autofocus value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Field label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Optional" />
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Role
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className={inputClass}>
              <option value="user">User</option>
              <option value="admin">Admin</option>
            </select>
          </label>
          {a.notice}
          <Button type="submit" variant="primary" busy={a.busy} disabled={!form.email} className="mt-1 self-start">
            Create account
          </Button>
        </form>
      )}
    </Modal>
  );
}

function UserPanel({ id, meId, onClose }: { id: string; meId: string; onClose: () => void }) {
  const { data, error, reload } = useData<AdminUserDetail>(`/api/admin/users/${encodeURIComponent(id)}`);
  const a = useAction();
  const [reason, setReason] = useState("");
  const [limit, setLimit] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState("");
  const u = data?.user;
  const isMe = id === meId;

  const patch = (body: Record<string, unknown>, done: string) =>
    a.run(async () => {
      await api(`/api/admin/users/${encodeURIComponent(id)}`, { method: "PATCH", body });
      await reload();
      return done;
    });

  return (
    <Modal open onClose={onClose} title={u ? u.name || u.email : "Account"} className="w-[min(94vw,720px)]">
      {error && <Notice>{error}</Notice>}
      {!data && !error && <p className="text-sm text-muted">Loading…</p>}
      {u && data && (
        <div className="flex max-h-[75vh] flex-col gap-1 overflow-y-auto pr-1">
          <div className="flex items-center gap-3 pb-2">
            <Avatar name={u.name} email={u.email} size={40} />
            <div className="min-w-0">
              <p className="truncate text-sm">{u.email}</p>
              <p className="font-mono text-xs text-muted">{u.id}</p>
            </div>
            <div className="ml-auto flex flex-wrap gap-1">
              {u.role === "admin" && <Badge tone="strong">Admin</Badge>}
              {u.status === "suspended" && <Badge tone="danger">Suspended</Badge>}
              {u.twoFactor && <Badge>2FA</Badge>}
{u.passkeys > 0 && <Badge>Passkey</Badge>}
            </div>
          </div>
          {a.notice}

          <div className="grid grid-cols-2 gap-3 py-3 sm:grid-cols-4">
            <Stat label="Today" value={data.usage.today} hint={data.usage.limit === null ? "no limit" : `of ${data.usage.limit}`} />
            <Stat label="All requests" value={compact(data.usage.totals.requests)} />
            <Stat label="Tokens" value={compact(u.tokensTotal)} />
            <Stat label="Last active" value={<span className="text-base">{ago(u.lastSeenAt)}</span>} hint={`joined ${new Date(u.createdAt).toLocaleDateString()}`} />
          </div>
          <Bars data={data.usage.days.map((d) => ({ day: d.day, value: d.requests }))} label="Requests per day" height={64} />
          {data.models.length > 0 && (
            <p className="mt-2 text-xs text-muted">
              Models: {data.models.map((m) => `${m.model} (${compact(m.requests)})`).join(", ")}
            </p>
          )}

          <Row title="Role" hint={isMe ? "You can't change your own role here." : "Admins can open this panel and have no daily limit."}>
            <Button
              disabled={isMe}
              busy={a.busy}
              onClick={() => void patch({ role: u.role === "admin" ? "user" : "admin" }, u.role === "admin" ? "Now a user." : "Now an admin.")}
            >
              {u.role === "admin" ? "Make user" : "Make admin"}
            </Button>
          </Row>

          <Row
            title="Daily request limit"
            hint={u.dailyLimit === null ? "Uses the site default (Settings)." : `${u.dailyLimit} requests per day for this account.`}
          >
            <input
              type="number"
              min={0}
              aria-label="Daily limit"
              placeholder="Default"
              value={limit ?? u.dailyLimit ?? ""}
              onChange={(e) => setLimit(e.target.value)}
              className={`${inputClass} w-28 py-2`}
            />
            <Button busy={a.busy} disabled={limit === null} onClick={() => void patch({ dailyLimit: limit === "" ? null : limit }, "Limit saved.").then(() => setLimit(null))}>
              Save
            </Button>
          </Row>

          <Row title="Set-password link" hint="A one-time link (24 h) to send the person if they forgot their password.">
            <Button
              busy={a.busy}
              onClick={() =>
                void a.run(async () => {
                  const r = await api<{ token: string }>(`/api/admin/users/${encodeURIComponent(id)}/reset`, { body: {} });
                  setLink(resetLink(r.token));
                })
              }
            >
              Create link
            </Button>
          </Row>
          {link && (
            <div className="flex items-center gap-2 pb-3">
              <code className="min-w-0 flex-1 rounded-lg border border-border bg-code px-3 py-2 font-mono text-xs break-all">{link}</code>
              <CopyButton text={link} label="Copy" showText className={copyBtn} />
            </div>
          )}

          {u.twoFactor && (
            <Row title="Two-step verification" hint="Turn it off if they lost their phone and their recovery codes.">
              <Button busy={a.busy} onClick={() => void patch({ disable2fa: true }, "Two-step verification turned off.")}>
                Turn off
              </Button>
            </Row>
          )}

          <Row title={`Devices · ${data.sessions.length}`} hint={data.sessions.map((s) => `${deviceName(s.userAgent)} (${ago(s.lastSeenAt)})`).join(", ") || "Not signed in anywhere."}>
            <Button
              busy={a.busy}
              disabled={!data.sessions.length}
              onClick={() =>
                void a.run(async () => {
                  const r = await api<{ count: number }>(`/api/admin/users/${encodeURIComponent(id)}/sessions`, { method: "DELETE" });
                  await reload();
                  return `Signed out ${r.count} device${r.count === 1 ? "" : "s"}.`;
                })
              }
            >
              Sign out everywhere
            </Button>
          </Row>

          {!isMe && (
            <Row
              title={u.status === "suspended" ? "Suspended" : "Suspend"}
              hint={u.status === "suspended" ? u.suspendedReason || "No reason given." : "Signs them out and blocks sign-in. Their data is kept."}
              stack={u.status !== "suspended"}
            >
              {u.status === "suspended" ? (
                <Button busy={a.busy} onClick={() => void patch({ status: "active" }, "Account restored.")}>
                  Restore
                </Button>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (shown to them)" aria-label="Suspension reason" className={`${inputClass} min-w-48 flex-1 py-2`} />
                  <Button variant="danger" busy={a.busy} onClick={() => void patch({ status: "suspended", reason }, "Account suspended.")}>
                    Suspend
                  </Button>
                </div>
              )}
            </Row>
          )}

          {!isMe && (
            <Row title="Delete account" hint="Removes the account, devices and usage for good. The audit log keeps its id." stack>
              <div className="flex flex-wrap gap-2">
                <input value={confirmDelete} onChange={(e) => setConfirmDelete(e.target.value)} placeholder={`Type ${u.email}`} aria-label="Confirm email" className={`${inputClass} min-w-48 flex-1 py-2`} />
                <Button
                  variant="danger"
                  busy={a.busy}
                  disabled={confirmDelete.trim().toLowerCase() !== u.email}
                  onClick={() =>
                    void a.run(async () => {
                      await api(`/api/admin/users/${encodeURIComponent(id)}`, { method: "DELETE" });
                      onClose();
                      window.location.reload();
                    })
                  }
                >
                  Delete
                </Button>
              </div>
            </Row>
          )}

          <h3 className="mt-4 mb-1 text-sm font-medium">Recent activity</h3>
          <AuditList items={data.audit} />
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- invites

function Invites() {
  const { data, error, reload } = useData<{ items: Invite[] }>("/api/admin/invites");
  const a = useAction();
  const [form, setForm] = useState({ note: "", maxUses: "1", days: "7" });
  // Read the clock once per visit: render must stay pure.
  const [now] = useState(() => Date.now());
  const link = (code: string) => productUrl(`/login?mode=signup&invite=${code}`);
  return (
    <>
      <p className="mb-4 text-sm leading-5 text-muted">
        Invite codes are needed to sign up when Settings &rarr; Sign-up is set to &quot;Invite only&quot;. Share the link; it opens sign-up with the
        code filled in.
      </p>
      <form
        className="mb-6 grid gap-3 sm:grid-cols-[1fr_110px_110px_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(async () => {
            await api("/api/admin/invites", { body: { note: form.note, maxUses: form.maxUses, days: form.days || null } });
            setForm({ ...form, note: "" });
            await reload();
            return "Invite created.";
          });
        }}
      >
        <Field label="Note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Who it's for" />
        <Field label="Uses" type="number" min={1} value={form.maxUses} onChange={(e) => setForm({ ...form, maxUses: e.target.value })} />
        <Field label="Days valid" type="number" min={1} value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} placeholder="Forever" />
        <Button type="submit" variant="primary" busy={a.busy}>
          Create invite
        </Button>
      </form>
      {a.notice}
      {error && <Notice>{error}</Notice>}
      {data && data.items.length === 0 && <p className="text-sm text-muted">No invites yet.</p>}
      <ul className="divide-y divide-border">
        {data?.items.map((i) => {
          const expired = i.expiresAt !== null && i.expiresAt < now;
          const usable = !i.revoked && !expired && i.uses < i.maxUses;
          return (
            <li key={i.code} className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2">
                  <code className="font-mono text-sm font-medium">{i.code}</code>
                  {i.revoked ? <Badge tone="danger">Revoked</Badge> : expired ? <Badge>Expired</Badge> : i.uses >= i.maxUses ? <Badge>Used up</Badge> : <Badge tone="strong">Active</Badge>}
                </p>
                <p className="mt-0.5 text-sm text-muted">
                  {i.note && `${i.note} · `}
                  {i.uses}/{i.maxUses} used · {i.expiresAt ? `${expired ? "expired" : "expires"} ${new Date(i.expiresAt).toLocaleDateString()}` : "never expires"}
                  {i.createdBy && ` · by ${i.createdBy}`}
                </p>
              </div>
              {usable && (
                <div className="flex gap-2">
                  <CopyButton text={link(i.code)} label="Copy link" showText className={copyBtn} />
                  <Button
                    variant="ghost"
                    onClick={() =>
                      void a.run(async () => {
                        await api(`/api/admin/invites/${encodeURIComponent(i.code)}`, { method: "DELETE" });
                        await reload();
                      })
                    }
                  >
                    Revoke
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

// ---------------------------------------------------------------- reports

/**
 * Reports about shared chats (docs/sharing.md#moderation): what was reported, as it was then,
 * and the three ways to close it. Removing a chat deletes its messages for everyone.
 */
function Reports() {
  const [status, setStatus] = useState<"open" | "resolved" | "dismissed" | "all">("open");
  const { data, error, reload } = useData<{ items: Report[] }>(`/api/admin/reports?status=${status}`);
  return (
    <>
      <p className="mb-4 max-w-2xl text-sm leading-6 text-muted">
        People report shared chats and messages here. You see only what was reported (with a little of the chat before it),
        not the rest of the chat. There are no automatic filters: every decision is yours.
      </p>
      <div className="mb-4 flex items-center gap-2">
        <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className={select} aria-label="Show reports">
          <option value="open">Open</option>
          <option value="resolved">Resolved</option>
          <option value="dismissed">Dismissed</option>
          <option value="all">All</option>
        </select>
        <Button variant="ghost" onClick={() => void reload()}>
          Refresh
        </Button>
      </div>
      {error && <Notice>{error}</Notice>}
      {data && !data.items.length && <p className="py-3 text-sm text-muted">No {status === "all" ? "" : status} reports.</p>}
      <ul className="flex flex-col gap-4">
        {data?.items.map((r) => <ReportCard key={r.id} report={r} onDone={() => void reload()} />)}
      </ul>
    </>
  );
}

function ReportCard({ report: r, onDone }: { report: Report; onDone: () => void }) {
  const { busy, run, notice } = useAction();
  const [note, setNote] = useState("");
  const act = (action: ReportAction) =>
    run(async () => {
      if (action === "remove_chat" && !window.confirm(`Remove "${r.chatTitle}" for everyone? Its messages are deleted.`)) return;
      await api(`/api/admin/reports/${r.id}`, { body: { action, note } });
      onDone();
    });
  return (
    <li className="rounded-2xl border border-border p-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{REPORT_REASONS[r.reason] ?? r.reason}</span>
        <Badge tone={r.status === "open" ? "danger" : "plain"}>{r.status}</Badge>
        {r.chatStatus !== "active" && <Badge>{r.chatStatus === "removed" ? "chat removed" : "chat deleted"}</Badge>}
        <span className="ml-auto text-xs text-muted" title={new Date(r.createdAt).toLocaleString()}>
          {ago(r.createdAt)}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted">
        &ldquo;{r.chatTitle}&rdquo; · owner {r.owner?.email ?? "deleted"} · reported by {r.reporter?.email ?? "someone with the link"}
        {r.messageId ? " · one message" : " · the whole chat"}
      </p>
      {r.details && <p className="mt-2 text-sm leading-6 whitespace-pre-wrap">{r.details}</p>}
      <details className="mt-3 rounded-xl bg-surface text-sm" open={r.status === "open"}>
        <summary className="cursor-pointer px-3 py-2 text-muted select-none">What was reported</summary>
        <ol className="flex flex-col gap-2 px-3 pb-3">
          {r.snapshot.map((m, i) => (
            <li key={i}>
              <span className="text-xs text-muted">{m.role === "user" ? m.author : "GTR"}</span>
              <p className="leading-6 break-words whitespace-pre-wrap">{m.content || "(no text)"}</p>
            </li>
          ))}
        </ol>
      </details>
      {r.status === "open" ? (
        <div className="mt-3 flex flex-col gap-2">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
            placeholder="Note (shown to the chat's members when you remove it)"
            aria-label="Note"
            className={inputClass}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" busy={busy} onClick={() => void act("dismiss")}>
              Dismiss
            </Button>
            {r.messageId && r.chatStatus === "active" && (
              <Button busy={busy} onClick={() => void act("remove_message")}>
                Remove message
              </Button>
            )}
            {r.chatStatus === "active" && (
              <Button variant="danger" busy={busy} onClick={() => void act("remove_chat")}>
                Remove chat
              </Button>
            )}
          </div>
          {notice}
        </div>
      ) : (
        r.resolution && <p className="mt-2 text-xs text-muted">{r.resolution}</p>
      )}
    </li>
  );
}

// ---------------------------------------------------------------- audit log

const ACTION_LABELS: Record<string, string> = {
  "account.signup": "Signed up",
  "account.delete": "Deleted their account",
  "account.email_change": "Changed email",
  "account.password_change": "Changed password",
  "account.password_reset": "Set password from a link",
  "account.2fa_enable": "Turned on two-step",
  "account.2fa_disable": "Turned off two-step",
  "account.recovery_codes": "New recovery codes",
  "account.passkey_add": "Added a passkey",
  "account.passkey_remove": "Removed a passkey",
  "account.sessions_revoke": "Signed out other devices",
  "account.session_revoke": "Signed out a device",
  "auth.login": "Signed in",
  "auth.login_failed": "Failed sign-in",
  "auth.login_blocked": "Sign-in blocked",
  "auth.mfa_failed": "Wrong two-step code",
  "auth.passkey_failed": "Failed passkey sign-in",
  "admin.user_create": "Admin added account",
  "admin.user_update": "Admin changed account",
  "admin.user_delete": "Admin deleted account",
  "admin.sessions_revoke": "Admin signed out devices",
  "admin.reset_link": "Admin made set-password link",
  "admin.invite_create": "Invite created",
  "admin.invite_revoke": "Invite revoked",
  "admin.settings": "Settings changed",
  "share.create": "Shared a chat",
  "share.delete": "Stopped sharing a chat",
  "share.member_add": "Added someone to a chat",
  "share.member_remove": "Removed someone from a chat",
  "share.leave": "Left a shared chat",
  "share.link_on": "Turned on a chat link",
  "share.link_off": "Turned off a chat link",
  "share.report": "Reported a chat",
  "admin.shared_message_remove": "Admin removed a message",
  "admin.shared_chat_remove": "Admin removed a chat",
  "admin.report_resolve": "Admin closed a report",
};

function AuditList({ items, onOpenUser }: { items: AuditEntry[]; onOpenUser?: (id: string) => void }) {
  if (!items.length) return <p className="py-3 text-sm text-muted">Nothing yet.</p>;
  return (
    <ul className="divide-y divide-border">
      {items.map((e) => {
        const detail = Object.entries(e.detail)
          .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
          .join(" · ");
        const who = (p: AuditEntry["actor"]) =>
          p && (onOpenUser ? <button type="button" onClick={() => onOpenUser(p.id)} className="underline-offset-4 hover:underline">{p.email}</button> : p.email);
        return (
          <li key={e.id} className="flex flex-col gap-0.5 py-2.5 text-sm sm:flex-row sm:items-baseline sm:gap-4">
            <time className="w-32 shrink-0 text-xs text-muted tabular-nums" dateTime={new Date(e.at).toISOString()} title={new Date(e.at).toLocaleString()}>
              {ago(e.at)}
            </time>
            <div className="min-w-0">
              <span className={e.action.endsWith("_failed") || e.action.endsWith("_blocked") ? "text-[var(--danger)]" : ""}>
                {ACTION_LABELS[e.action] ?? e.action}
              </span>
              <span className="text-muted">
                {e.actor && <> · {who(e.actor)}</>}
                {e.target && e.target.id !== e.actor?.id && <> → {who(e.target)}</>}
                {e.ip && <> · {e.ip}</>}
              </span>
              {detail && <p className="truncate text-xs text-muted" title={detail}>{detail}</p>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Audit({ onOpenUser }: { onOpenUser: (id: string) => void }) {
  const [action, setAction] = useState("");
  const [page, setPage] = useState(1);
  const { data, error } = useData<Page<AuditEntry>>(`/api/admin/audit?${new URLSearchParams({ action, page: String(page) })}`);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <select aria-label="Event type" value={action} onChange={(e) => (setAction(e.target.value), setPage(1))} className={select}>
          <option value="">All events</option>
          <option value="auth.">Sign-ins</option>
          <option value="auth.login_failed">Failed sign-ins</option>
          <option value="account.">Account changes</option>
          <option value="admin.">Admin actions</option>
        </select>
      </div>
      {error && <Notice>{error}</Notice>}
      {data && <AuditList items={data.items} onOpenUser={onOpenUser} />}
      {data && pages > 1 && (
        <div className="mt-4 flex items-center justify-end gap-2 text-sm text-muted">
          <Button variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Newer
          </Button>
          <span className="tabular-nums">
            {page} / {pages}
          </span>
          <Button variant="ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Older
          </Button>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- settings

function SettingsSection() {
  const { data, error, reload } = useData<{ settings: AdminSettings; env: { mode: string; adminEmails: boolean } }>("/api/admin/settings");
  const [draft, setDraft] = useState<AdminSettings | null>(null);
  const a = useAction();
  if (error) return <Notice>{error}</Notice>;
  if (!data) return <p className="text-sm text-muted">Loading…</p>;
  const s = draft ?? data.settings;
  const set = (patch: Partial<AdminSettings>) => setDraft({ ...s, ...patch });
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(data.settings);

  return (
    <>
      <Row title="Accounts mode" hint={<>Set on the server with <code>NEURALGTR_ACCOUNTS</code> (off, optional, required). Restart to change it.</>}>
        <Badge tone="strong">{data.env.mode}</Badge>
      </Row>
      <Row
        title="Admin emails"
        hint={
          data.env.adminEmails
            ? "NEURALGTR_ADMIN_EMAILS is set: those addresses are admins when they sign up."
            : "NEURALGTR_ADMIN_EMAILS is not set: the first account became the admin. Set it on a public server."
        }
      />
      <Row title="Sign-up" hint="Who can create an account. Admins can always add people from Users.">
        <select aria-label="Sign-up" value={s.signup} onChange={(e) => set({ signup: e.target.value as AdminSettings["signup"] })} className={select}>
          <option value="open">Open to anyone</option>
          <option value="invite">Invite only</option>
          <option value="closed">Closed</option>
        </select>
      </Row>
      <Row title="Sign-up prompt for guests" hint="Guests can always chat without an account. After this many messages GTR offers, once, to sign up or sign in. 0 turns it off.">
        <input
          type="number"
          min={0}
          aria-label="Messages between prompts"
          value={s.signupPromptEvery}
          onChange={(e) => set({ signupPromptEvery: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      <Row title="Daily request limit" hint="Model requests per account per day (UTC). Empty = unlimited. Admins and per-account limits override it.">
        <input
          type="number"
          min={0}
          aria-label="Daily request limit"
          placeholder="Unlimited"
          value={s.dailyLimit ?? ""}
          onChange={(e) => set({ dailyLimit: e.target.value === "" ? null : Number(e.target.value) })}
          className={`${inputClass} w-32 py-2`}
        />
      </Row>
      <Row
        title="Messages per minute"
        hint="Chat messages one account may send per minute; guests are counted by IP address. 0 = no limit. Admins are not limited."
      >
        <input
          type="number"
          min={0}
          aria-label="Messages per minute"
          value={s.perMinute}
          onChange={(e) => set({ perMinute: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      <Row
        title="Replies at the same time"
        hint="Replies one account (or guest IP) may have streaming at once, so a few people can't fill the GPU. 0 = no limit."
      >
        <input
          type="number"
          min={0}
          aria-label="Replies at the same time"
          value={s.concurrent}
          onChange={(e) => set({ concurrent: Number(e.target.value) })}
          className={`${inputClass} w-28 py-2`}
        />
      </Row>
      <Row title="Announcement" hint="A short message shown above the chat for everyone (maintenance, news). Empty hides it." stack>
        <textarea
          value={s.announcement}
          onChange={(e) => set({ announcement: e.target.value })}
          maxLength={500}
          rows={3}
          aria-label="Announcement"
          className={`${inputClass} sm:max-w-xl`}
        />
      </Row>
      <div className="sticky bottom-0 flex items-center gap-3 border-t border-border bg-background py-4">
        <Button
          variant="primary"
          busy={a.busy}
          disabled={!dirty}
          onClick={() =>
            void a.run(async () => {
              await api("/api/admin/settings", { method: "PATCH", body: draft });
              setDraft(null);
              await reload();
              return "Saved.";
            })
          }
        >
          Save settings
        </Button>
        {dirty && (
          <Button variant="ghost" onClick={() => setDraft(null)}>
            Discard
          </Button>
        )}
        <div className="min-w-0 flex-1">{a.notice}</div>
      </div>
    </>
  );
}
