"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { Avatar, PageHeader } from "@/components/account/ui";
import { ChipIcon, FileIcon, FlagIcon, GlobeIcon, LogoMark, MonitorIcon, PlusIcon, SearchIcon, SettingsIcon, ShieldIcon, SidebarIcon, SignOutIcon, SparkleIcon, UserIcon, UsersIcon } from "@/components/ui/icons";
import { api } from "@/lib/accounts/client";
import type { PublicUser, SessionInfo } from "@/lib/accounts/types";
import { SECTION_GROUPS, SECTION_PERMISSION, consolePath, routeOfPathname, type ConsoleRoute, type SectionId } from "@/lib/admin-routes";

import { CommandPalette } from "./command-palette";
import { ConsoleLink, ConsoleProvider, makeConsole, useConsole } from "./console-context";
import { Analytics } from "./sections/analytics";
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
import { useStaffRoleInfo } from "./shared";

const ICONS: Record<SectionId, ReactNode> = {
  overview: <SparkleIcon size={17} />,
  analytics: <ChipIcon size={17} />,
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
  const nav = useTranslations("admin.nav");
  const roleInfo = useStaffRoleInfo();
  const [me, setMe] = useState<PublicUser | null | undefined>(undefined);
  const [productOrigin, setProductOrigin] = useState("");
  const [route, setRoute] = useState<ConsoleRoute>(initial);
  const [palette, setPalette] = useState(false);
  const [drawer, setDrawer] = useState(false);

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

  const allowed = console.can(SECTION_PERMISSION[route.section]);
  const title = route.userId ? nav("account") : nav("section", { id: route.section });
  const signOut = async () => {
    await api("/api/auth/logout", { method: "POST", body: {} }).catch(() => undefined);
    window.location.replace("/login");
  };
  const sidebar = (
    <ConsoleSidebar
      me={me}
      current={route.section}
      roleLabel={roleInfo[me.staffRole].label}
      onGo={(s) => {
        setDrawer(false);
        go({ section: s });
      }}
      onSearch={() => {
        setDrawer(false);
        setPalette(true);
      }}
      productUrl={productUrl}
      onSignOut={signOut}
    />
  );

  return (
    <ConsoleProvider value={console}>
      <div className="flex h-dvh bg-background text-foreground">
        <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-sidebar max-md:hidden">{sidebar}</aside>
        {/* Phones: the same sidebar as a drawer, opened from the top bar. */}
        {drawer && (
          <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label={t("adminSections")}>
            <button type="button" aria-label={t("closeMenu")} className="absolute inset-0 bg-[var(--overlay)]" onClick={() => setDrawer(false)} />
            <aside className="relative flex h-full w-[min(18rem,85vw)] flex-col bg-sidebar shadow-[var(--shadow)]">{sidebar}</aside>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3 sm:px-6">
            <button
              type="button"
              onClick={() => setDrawer(true)}
              aria-label={t("openMenu")}
              className="flex size-11 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-foreground md:hidden"
            >
              <SidebarIcon size={18} />
            </button>
            <nav aria-label={t("breadcrumb")} className="flex min-w-0 items-center gap-2 text-sm">
              <span className="text-muted max-sm:hidden">{t("admin")}</span>
              <span className="text-muted max-sm:hidden" aria-hidden>
                /
              </span>
              {route.userId ? (
                <>
                  <ConsoleLink to={{ section: "users" }} className="text-muted hover:text-foreground">
                    {nav("section", { id: "users" })}
                  </ConsoleLink>
                  <span className="text-muted" aria-hidden>
                    /
                  </span>
                </>
              ) : null}
              <span className="truncate font-medium">{title}</span>
            </nav>
            <button
              type="button"
              onClick={() => setPalette(true)}
              aria-label={t("searchTheConsole")}
              aria-keyshortcuts="Meta+K Control+K"
              className="ml-auto flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm text-muted hover:bg-hover hover:text-foreground max-sm:size-11 max-sm:justify-center max-sm:border-0 max-sm:px-0"
            >
              <SearchIcon size={15} />
              <span className="max-sm:hidden">{t("search")}</span>
              <kbd className="rounded border border-border px-1 text-[11px] max-sm:hidden">{t("k")}</kbd>
            </button>
          </header>
          <main id="admin-main" className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-7xl px-4 pt-6 pb-16 sm:px-8">
              <h1 className="mb-6 text-2xl font-semibold tracking-tight">{title}</h1>
              {!allowed ? (
                <p className="text-sm text-muted">{t("roleCantOpen", { role: roleInfo[me.staffRole].label })}</p>
              ) : route.userId ? (
                <UserPage key={route.userId} id={route.userId} />
              ) : (
                <Section id={route.section} docSlug={route.docSlug} />
              )}
            </div>
          </main>
        </div>
        <CommandPalette open={palette} onClose={() => setPalette(false)} />
      </div>
    </ConsoleProvider>
  );
}

/** The console's sidebar: its own name, search, the sections in groups, and who is signed in. */
function ConsoleSidebar({
  me,
  current,
  roleLabel,
  onGo,
  onSearch,
  productUrl,
  onSignOut,
}: {
  me: PublicUser;
  current: SectionId;
  roleLabel: string;
  onGo: (s: SectionId) => void;
  onSearch: () => void;
  productUrl: (path: string) => string;
  onSignOut: () => void;
}) {
  const t = useTranslations("admin.adminApp");
  const nav = useTranslations("admin.nav");
  const c = useConsole();
  return (
    <>
      <div className="flex h-14 shrink-0 items-center gap-2.5 px-4">
        <span className="flex size-8 items-center justify-center rounded-lg bg-foreground text-background">
          <LogoMark size={16} />
        </span>
        <span className="text-sm leading-tight font-semibold">{t("console")}</span>
      </div>
      <div className="px-3 pb-2">
        <button
          type="button"
          onClick={onSearch}
          className="flex h-9 w-full items-center gap-2 rounded-lg border border-border bg-background px-3 text-sm text-muted hover:text-foreground"
        >
          <SearchIcon size={15} />
          <span>{t("search")}</span>
          <kbd className="ml-auto text-[11px]">{t("k")}</kbd>
        </button>
      </div>
      <nav aria-label={t("adminSections")} className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {SECTION_GROUPS.map((g) => {
          const sections = g.sections.filter((s) => c.can(SECTION_PERMISSION[s]));
          if (!sections.length) return null;
          return (
            <div key={g.id} className="mb-4">
              <p className="px-3 pb-1 text-[11px] font-medium tracking-wide text-muted uppercase">{nav("group", { id: g.id })}</p>
              {sections.map((s) => (
                <a
                  key={s}
                  href={consolePath(c.base, { section: s })}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                    e.preventDefault();
                    onGo(s);
                  }}
                  aria-current={current === s ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors max-md:py-2.5 ${
                    current === s ? "bg-hover font-medium text-foreground" : "text-foreground/75 hover:bg-hover hover:text-foreground"
                  }`}
                >
                  {ICONS[s]}
                  {nav("section", { id: s })}
                </a>
              ))}
            </div>
          );
        })}
      </nav>
      <div className="border-t border-border p-3">
        <div className="flex items-center gap-2.5 px-2 py-1.5">
          <Avatar name={me.name} email={me.email} size={30} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm">{me.name || me.email}</p>
            <p className="truncate text-xs text-muted">{roleLabel}</p>
          </div>
        </div>
        <a href={productUrl("/app")} className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-foreground/75 hover:bg-hover hover:text-foreground">
          <LogoMark size={15} />
          {t("openProduct")}
        </a>
        <a href={productUrl("/account")} className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-foreground/75 hover:bg-hover hover:text-foreground">
          <UserIcon size={16} />
          {t("yourAccount")}
        </a>
        <button
          type="button"
          onClick={onSignOut}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-foreground/75 hover:bg-hover hover:text-foreground"
        >
          <SignOutIcon size={16} />
          {t("signOut")}
        </button>
      </div>
    </>
  );
}

function Section({ id, docSlug }: { id: SectionId; docSlug?: string }) {
  switch (id) {
    case "overview":
      return <Overview />;
    case "analytics":
      return <Analytics />;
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
