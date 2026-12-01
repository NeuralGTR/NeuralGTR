"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { Avatar, PageHeader } from "@/components/account/ui";
import { FileIcon, FlagIcon, GlobeIcon, MonitorIcon, PlusIcon, SearchIcon, SettingsIcon, ShieldIcon, SparkleIcon, UsersIcon } from "@/components/ui/icons";
import { api } from "@/lib/accounts/client";
import type { PublicUser, SessionInfo } from "@/lib/accounts/types";
import { SECTION_IDS, SECTION_LABELS, SECTION_PERMISSION, consolePath, routeOfPathname, type ConsoleRoute, type SectionId } from "@/lib/admin-routes";

import { CommandPalette } from "./command-palette";
import { ConsoleProvider, makeConsole } from "./console-context";
import { Audit } from "./sections/audit";
import { DocsSection } from "./sections/docs";
import { Invites } from "./sections/invites";
import { Overview } from "./sections/overview";
import { Reports } from "./sections/reports";
import { SettingsSection } from "./sections/settings";
import { Staff } from "./sections/staff";
import { System } from "./sections/system";
import { UserPage } from "./sections/user-page";
import { Users } from "./sections/users";
import { selectClass, useStaffRoleInfo } from "./shared";

const ICONS: Record<SectionId, ReactNode> = {
  overview: <SparkleIcon size={17} />,
  users: <UsersIcon size={17} />,
  reports: <FlagIcon size={17} />,
  invites: <PlusIcon size={17} />,
  audit: <FileIcon size={17} />,
  staff: <ShieldIcon size={17} />,
  system: <MonitorIcon size={17} />,
  settings: <SettingsIcon size={17} />,
  docs: <GlobeIcon size={17} />,
};

/**
 * The admin console (docs/product/admin.md): accounts, usage, reports about shared chats, invites, the audit
 * log, staff, system health and site settings. Private chats are not here: they never reach the server.
 *
 * Each section has its own address under `base` (bookmarkable, docs/product/admin.md#sections-and-links); moving between
 * them updates the address without reloading. Sections the staff role can't open are not shown, and
 * the API refuses them anyway.
 */
export function AdminApp({ base, initial }: { base: string; initial: ConsoleRoute }) {
  const t = useTranslations("admin.adminApp");
  const roleInfo = useStaffRoleInfo();
  const [me, setMe] = useState<PublicUser | null | undefined>(undefined);
  const [productOrigin, setProductOrigin] = useState("");
  const [route, setRoute] = useState<ConsoleRoute>(initial);
  const [palette, setPalette] = useState(false);

  useEffect(() => {
    api<SessionInfo>("/api/auth/session")
      .then((s) => {
        if (!s.user) window.location.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
        setProductOrigin(s.appUrl ?? "");
        setMe(s.user);
      })
      .catch(() => setMe(null));
  }, []);

  // Back and forward move between console pages.
  useEffect(() => {
    const onPop = () => setRoute(routeOfPathname(base, window.location.pathname) ?? { section: "overview" });
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [base]);

  // Cmd+K (Ctrl+K elsewhere) opens the command palette from anywhere in the console.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = useCallback(
    (r: ConsoleRoute) => {
      const path = consolePath(base, r);
      if (path !== window.location.pathname) window.history.pushState(null, "", path);
      setRoute(r);
      document.getElementById("admin-main")?.scrollTo(0, 0);
    },
    [base],
  );

  const console = useMemo(() => (me ? makeConsole(me, base, productOrigin, go) : null), [me, base, productOrigin, go]);
  const productUrl = (path: string) => `${productOrigin || (typeof window === "undefined" ? "" : window.location.origin)}${path}`;

  if (me === undefined) return <div className="h-dvh bg-background" />;
  if (!me || !console || !me.staffRole) {
    return (
      <div className="flex h-dvh flex-col bg-background text-foreground">
        <PageHeader title={t("admin")} back={productUrl("/app")} />
        <main className="mx-auto w-full max-w-lg px-5 py-12">
          <h2 className="text-2xl font-semibold tracking-tight">{t("staffOnly")}</h2>
          <p className="mt-2 text-sm text-muted">{t("thisAccountCanT")}</p>
        </main>
      </div>
    );
  }

  const sections = SECTION_IDS.filter((s) => console.can(SECTION_PERMISSION[s]));
  const allowed = console.can(SECTION_PERMISSION[route.section]);
  const title = route.userId ? "Account" : SECTION_LABELS[route.section];

  return (
    <ConsoleProvider value={console}>
      <div className="flex h-dvh flex-col bg-background text-foreground">
        <PageHeader
          title={t("admin")}
          back={productUrl("/app")}
          right={
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPalette(true)}
                aria-label={t("searchTheConsole")}
                aria-keyshortcuts="Meta+K Control+K"
                className="flex h-9 items-center gap-2 rounded-full border border-border px-3 text-sm text-muted hover:bg-hover hover:text-foreground max-sm:w-9 max-sm:justify-center max-sm:px-0"
              >
                <SearchIcon size={15} />
                <span className="max-sm:hidden">{t("search")}</span>
                <kbd className="text-[11px] max-sm:hidden">{t("k")}</kbd>
              </button>
              <a href={productUrl("/account")} className="flex items-center gap-2 rounded-full px-2 py-1 text-sm text-muted hover:bg-hover hover:text-foreground">
                <Avatar name={me.name} email={me.email} size={26} />
                <span className="max-md:hidden">{me.email}</span>
                <span className="text-[11px] max-sm:hidden">{roleInfo[me.staffRole].label}</span>
              </a>
            </div>
          }
        />
        <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col md:flex-row">
          {/* Phones: one menu of sections instead of a scrolling row of eight tabs. */}
          <div className="border-b border-border px-4 py-2 md:hidden">
            <select
              aria-label={t("adminSection")}
              value={route.section}
              onChange={(e) => go({ section: e.target.value as SectionId })}
              className={`${selectClass} h-11 w-full text-base`}
            >
              {sections.map((s) => (
                <option key={s} value={s}>
                  {SECTION_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
          <nav aria-label={t("adminSections")} className="flex w-56 shrink-0 flex-col gap-1 px-4 py-6 max-md:hidden">
            {sections.map((s) => (
              <a
                key={s}
                href={consolePath(base, { section: s })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  go({ section: s });
                }}
                aria-current={route.section === s ? "page" : undefined}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
                  route.section === s ? "bg-hover font-medium text-foreground" : "text-foreground/80 hover:bg-hover hover:text-foreground"
                }`}
              >
                {ICONS[s]}
                {SECTION_LABELS[s]}
              </a>
            ))}
          </nav>
          <main id="admin-main" className="min-h-0 flex-1 overflow-y-auto px-4 pb-12 sm:px-8 md:pt-6">
            <h2 className="mt-5 mb-4 text-2xl font-semibold tracking-tight md:mt-1">{title}</h2>
            {!allowed ? (
              <p className="text-sm text-muted">{t("roleCantOpen", { role: roleInfo[me.staffRole].label })}</p>
            ) : route.userId ? (
              <UserPage key={route.userId} id={route.userId} />
            ) : (
              <Section id={route.section} docSlug={route.docSlug} />
            )}
          </main>
        </div>
        <CommandPalette open={palette} onClose={() => setPalette(false)} />
      </div>
    </ConsoleProvider>
  );
}

function Section({ id, docSlug }: { id: SectionId; docSlug?: string }) {
  switch (id) {
    case "overview":
      return <Overview />;
    case "users":
      return <Users />;
    case "reports":
      return <Reports />;
    case "invites":
      return <Invites />;
    case "audit":
      return <Audit />;
    case "staff":
      return <Staff />;
    case "system":
      return <System />;
    case "settings":
      return <SettingsSection />;
    case "docs":
      return <DocsSection slug={docSlug ?? null} />;
  }
}
