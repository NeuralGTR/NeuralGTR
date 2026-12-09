"use client";

import { useTranslations } from "next-intl";
import Image from "next/image";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { Avatar } from "@/components/account/ui";
import { ArrowUpRightIcon, ChipIcon, FileIcon, FlagIcon, GlobeIcon, LogoLockup, MonitorIcon, PlusIcon, SearchIcon, SettingsIcon, ShieldIcon, SidebarIcon, SignOutIcon, SparkleIcon, UserIcon, UsersIcon } from "@/components/ui/icons";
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
import "./console.css";

/** Sections drawn as a dashboard of their own panels; the rest sit in one panel on the canvas. */
const DASHBOARDS: ReadonlySet<SectionId> = new Set(["overview", "analytics", "system", "staff"]);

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

  if (me === undefined) return <div className="console h-dvh" />;
  if (!me || !console || !me.staffRole) {
    return (
      <div className="console flex h-dvh items-center justify-center px-5 text-foreground">
        <main className="console-panel w-full max-w-md p-8">
          <LogoLockup height={22} />
          <p className="console-eyebrow mt-8">{t("console")}</p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight">{t("staffOnly")}</h2>
          <p className="mt-2 text-sm text-muted">{t("thisAccountCanT")}</p>
          <a href={productUrl("/app")} className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-accent-ink hover:underline">
            {t("openProduct")}
            <ArrowUpRightIcon size={14} />
          </a>
        </main>
      </div>
    );
  }

  const allowed = console.can(SECTION_PERMISSION[route.section]);
  const title = route.userId ? nav("account") : nav("section", { id: route.section });
  const group = SECTION_GROUPS.find((g) => g.sections.includes(route.section))?.id ?? "insights";
  const dashboard = DASHBOARDS.has(route.section) && !route.userId;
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
      <div className="console flex h-dvh text-foreground">
        <aside className="console-rail flex w-64 shrink-0 flex-col max-md:hidden">{sidebar}</aside>
        {/* Phones: the same rail as a drawer, opened from the top bar. */}
        {drawer && (
          <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label={t("adminSections")}>
            <button type="button" aria-label={t("closeMenu")} className="absolute inset-0 bg-black/50" onClick={() => setDrawer(false)} />
            <aside className="console-rail relative flex h-full w-[min(18rem,85vw)] flex-col shadow-2xl">{sidebar}</aside>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background px-3 sm:px-6">
            <button
              type="button"
              onClick={() => setDrawer(true)}
              aria-label={t("openMenu")}
              className="flex size-11 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-foreground md:hidden"
            >
              <SidebarIcon size={18} />
            </button>
            <nav aria-label={t("breadcrumb")} className="flex min-w-0 items-center gap-2 font-mono text-[13px]">
              <span className="text-muted max-sm:hidden">{nav("group", { id: group })}</span>
              <span className="text-muted/60 max-sm:hidden" aria-hidden>
                /
              </span>
              {route.userId ? (
                <>
                  <ConsoleLink to={{ section: "users" }} className="text-muted hover:text-foreground">
                    {nav("section", { id: "users" })}
                  </ConsoleLink>
                  <span className="text-muted/60" aria-hidden>
                    /
                  </span>
                </>
              ) : null}
              <span className="truncate text-foreground">{title}</span>
            </nav>
            <button
              type="button"
              onClick={() => setPalette(true)}
              aria-label={t("searchTheConsole")}
              aria-keyshortcuts="Meta+K Control+K"
              className="ml-auto flex h-9 w-72 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm text-muted hover:border-accent-ink/40 hover:text-foreground max-lg:w-auto max-sm:size-11 max-sm:justify-center max-sm:border-0 max-sm:bg-transparent max-sm:px-0"
            >
              <SearchIcon size={15} />
              <span className="max-sm:hidden">{t("searchTheConsole")}</span>
              <kbd className="ml-auto rounded border border-border bg-background px-1.5 font-mono text-[11px] max-sm:hidden">{t("k")}</kbd>
            </button>
          </header>
          <main id="admin-main" className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-7xl px-4 pt-7 pb-16 sm:px-8">
              <div className="mb-6">
                <p className="console-eyebrow">{nav("group", { id: group })}</p>
                <h1 className="mt-1 text-[28px] leading-tight font-semibold tracking-tight">{title}</h1>
              </div>
              {!allowed ? (
                <div className="console-panel p-6 text-sm text-muted">{t("roleCantOpen", { role: roleInfo[me.staffRole].label })}</div>
              ) : route.userId ? (
                <div className="console-panel p-4 sm:p-6">
                  <UserPage key={route.userId} id={route.userId} />
                </div>
              ) : dashboard ? (
                <Section id={route.section} docSlug={route.docSlug} />
              ) : (
                <div className="console-panel p-4 sm:p-6">
                  <Section id={route.section} docSlug={route.docSlug} />
                </div>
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
      <div className="flex h-16 shrink-0 items-center gap-2.5 px-5">
        {/* The rail is always dark, so it always shows the white lockup. */}
        <Image src="/brand/lockup-dark-v4.png" alt={t("console")} width={119} height={24} priority />
        <span className="rounded-md bg-[var(--accent)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-white uppercase">{t("admin")}</span>
      </div>
      <div className="px-3 pb-3">
        <button
          type="button"
          onClick={onSearch}
          className="flex h-9 w-full items-center gap-2 rounded-lg border border-[var(--rail-border)] bg-[var(--rail-hover)] px-3 text-sm text-[var(--rail-muted)] hover:text-[var(--rail-fg)]"
        >
          <SearchIcon size={15} />
          <span>{t("search")}</span>
          <kbd className="ml-auto font-mono text-[11px]">{t("k")}</kbd>
        </button>
      </div>
      <nav aria-label={t("adminSections")} className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {SECTION_GROUPS.map((g) => {
          const sections = g.sections.filter((s) => c.can(SECTION_PERMISSION[s]));
          if (!sections.length) return null;
          return (
            <div key={g.id} className="mb-4">
              <p className="px-3 pb-1.5 font-mono text-[10px] font-medium tracking-[0.12em] text-[var(--rail-muted)] uppercase opacity-80">{nav("group", { id: g.id })}</p>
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
                  className="console-rail-link flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors max-md:py-2.5"
                >
                  {ICONS[s]}
                  {nav("section", { id: s })}
                </a>
              ))}
            </div>
          );
        })}
      </nav>
      <div className="border-t border-[var(--rail-border)] p-3">
        <a href={productUrl("/app")} className="console-rail-link flex items-center gap-3 rounded-lg px-3 py-1.5 text-sm max-md:py-2.5">
          <ArrowUpRightIcon size={16} />
          {t("openProduct")}
        </a>
        <a href={productUrl("/account")} className="console-rail-link flex items-center gap-3 rounded-lg px-3 py-1.5 text-sm max-md:py-2.5">
          <UserIcon size={16} />
          {t("yourAccount")}
        </a>
        <div className="mt-2 flex items-center gap-2.5 rounded-lg bg-[var(--rail-hover)] py-2 pr-1 pl-2.5">
          <Avatar name={me.name} email={me.email} size={30} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm text-[var(--rail-fg)]">{me.name || me.email}</p>
            <p className="truncate font-mono text-[11px] text-[var(--rail-muted)]">{roleLabel}</p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            aria-label={t("signOut")}
            title={t("signOut")}
            className="console-rail-link flex size-9 shrink-0 items-center justify-center rounded-lg max-md:size-11"
          >
            <SignOutIcon size={16} />
          </button>
        </div>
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
