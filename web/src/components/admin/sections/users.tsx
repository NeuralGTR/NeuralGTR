"use client";

import { useEffect, useState } from "react";

import { Avatar, Button, Notice, inputClass } from "@/components/account/ui";
import { DownloadIcon, PlusIcon, SearchIcon } from "@/components/ui/icons";
import { useAdminData } from "@/hooks/use-admin-data";
import { ago, compact } from "@/lib/accounts/client";
import { STAFF_ROLES, STAFF_ROLE_INFO } from "@/lib/accounts/permissions";
import type { AdminUserRow, Page } from "@/lib/accounts/types";

import { AddUserDialog } from "../add-user-dialog";
import { ConsoleLink, useConsole } from "../console-context";
import { ExportLink, Pager, UserBadges, selectClass } from "../shared";

/** Every account: search, filter, sort, add, export. Each row opens the account's own page. */
export function Users() {
  const { can } = useConsole();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const filters = new URLSearchParams({ q: query, role, status, sort });
  const { data, error, reload } = useAdminData<Page<AdminUserRow>>(`/api/admin/users?${filters}&page=${page}`);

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
        <div className="relative w-full min-w-52 flex-1 sm:w-auto">
          <SearchIcon size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search email, name or id" aria-label="Search accounts" className={`${inputClass} py-2 pl-9`} />
        </div>
        <select aria-label="Role" value={role} onChange={(e) => (setRole(e.target.value), setPage(1))} className={selectClass}>
          <option value="">All accounts</option>
          <option value="user">Not staff</option>
          <option value="admin">All staff</option>
          {STAFF_ROLES.map((r) => (
            <option key={r} value={r}>
              Staff: {STAFF_ROLE_INFO[r].label}
            </option>
          ))}
        </select>
        <select aria-label="Status" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} className={selectClass}>
          <option value="">Any status</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="2fa">Two-step on</option>
        </select>
        <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)} className={selectClass}>
          <option value="newest">Newest</option>
          <option value="oldest">Oldest</option>
          <option value="active">Recently active</option>
          <option value="usage">Most requests</option>
          <option value="email">Email A-Z</option>
        </select>
        {can("data.export") && (
          <ExportLink href={`/api/admin/export/users?${filters}`}>
            <DownloadIcon size={15} /> CSV
          </ExportLink>
        )}
        {can("users.manage") && (
          <Button variant="primary" onClick={() => setAdding(true)}>
            <PlusIcon size={15} /> Add account
          </Button>
        )}
      </div>
      {error && <Notice>{error}</Notice>}
      {data && (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm sm:min-w-[640px]">
              <thead className="border-b border-border text-xs text-muted">
                <tr>
                  <th className="py-2 pr-3 font-medium">Account</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium max-sm:hidden">Today</th>
                  <th className="py-2 pr-3 font-medium max-sm:hidden">Total</th>
                  <th className="py-2 pr-3 font-medium max-sm:text-right">Last active</th>
                  <th className="py-2 font-medium max-sm:hidden">Joined</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.items.map((u) => (
                  <tr key={u.id} className="hover:bg-hover">
                    <td className="py-2.5 pr-3 max-sm:w-1/2 max-sm:max-w-0">
                      <ConsoleLink to={{ section: "users", userId: u.id }} className="flex items-center gap-2.5">
                        <Avatar name={u.name} email={u.email} size={28} />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{u.name || u.email}</span>
                          {u.name && <span className="block truncate text-xs text-muted">{u.email}</span>}
                        </span>
                      </ConsoleLink>
                    </td>
                    <td className="py-2.5 pr-3">
                      <UserBadges u={u} />
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums max-sm:hidden">
                      {u.requestsToday}
                      {u.dailyLimit !== null && <span className="text-muted"> / {u.dailyLimit}</span>}
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums max-sm:hidden">{compact(u.requestsTotal)}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-muted max-sm:pr-0 max-sm:text-right">{ago(u.lastSeenAt)}</td>
                    <td className="py-2.5 text-muted max-sm:hidden">{new Date(u.createdAt).toLocaleDateString()}</td>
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
            <Pager page={page} pages={pages} onPage={setPage} />
          </div>
        </>
      )}
      <AddUserDialog open={adding} onClose={() => setAdding(false)} onAdded={() => void reload()} />
    </>
  );
}
