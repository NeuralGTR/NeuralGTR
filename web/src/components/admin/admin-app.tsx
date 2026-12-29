"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Avatar } from "@/components/account/ui";
import { ArrowUpRightIcon, LogoLockup, SearchIcon, SidebarIcon, SignOutIcon } from "@/components/ui/icons";
import { useDismiss } from "@/hooks/use-dismiss";
import { api } from "@/lib/accounts/client";
import type { PublicUser, SessionInfo } from "@/lib/accounts/types";
import { SECTION_GROUPS, SECTION_PERMISSION, consolePath, routeOfPathname, type ConsoleRoute, type SectionId } from "@/lib/admin-routes";

import { CommandPalette } from "./command-palette";
import { ConsoleProvider, makeConsole, useConsole } from "./console-context";
import { Analytics } from "./sections/analytics";
import { Audit } from "./sections/audit";
import { DocsSection } from "./sections/docs";
import { Installs } from "./sections/installs";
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
  const drawerBox = useRef<HTMLElement>(null);
  useDismiss(drawer, () => setDrawer(false), drawerBox);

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

  if (me === undefined) {
    return (
      <div className="console flex h-dvh items-center justify-center" role="status" aria-label={t("loading")}>
        <LogoLockup height={22} />
      </div>
    );
  }
  if (!me || !console || !me.staffRole) {
    return (
      <div className="console flex h-dvh items-center justify-center px-5 text-foreground">
        <main className="w-full max-w-md">
          <LogoLockup height={22} />
          <h1 className="mt-8 text-2xl font-semibold tracking-tight">{t("staffOnly")}</h1>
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
        <aside className="flex w-60 shrink-0 flex-col border-r border-border max-md:hidden">{sidebar}</aside>
        {/* Phones: the same menu as a drawer, opened from the top bar. */}
        {drawer && (
          <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label={t("adminSections")}>
            <button type="button" aria-label={t("closeMenu")} className="absolute inset-0 bg-black/50" onClick={() => setDrawer(false)} />
            <aside ref={drawerBox} className="relative flex h-full w-[min(18rem,85vw)] flex-col bg-background shadow-2xl">{sidebar}</aside>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center border-b border-border px-2 md:hidden">
            <button type="button" onClick={() => setDrawer(true)} aria-label={t("openMenu")} className="flex size-11 items-center justify-center rounded-lg text-muted hover:text-foreground">
              <SidebarIcon size={18} />
            </button>
            <span className="min-w-0 flex-1 truncate text-center font-medium">{title}</span>
            <button type="button" onClick={() => setPalette(true)} aria-label={t("searchTheConsole")} className="flex size-11 items-center justify-center rounded-lg text-muted hover:text-foreground">
              <SearchIcon size={18} />
            </button>
          </header>
          <main id="admin-main" className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-5xl px-5 pt-10 pb-20 max-md:pt-6 sm:px-10">
              {/* An account's page is headed by the person's name; on phones the top bar has the section's. */}
              {!route.userId && <h1 className="mb-8 text-3xl font-semibold tracking-tight max-md:sr-only">{title}</h1>}
              <div className="[&>section:first-child]:border-t-0 [&>section:first-child]:pt-0">
                {!allowed ? (
                  <p className="text-sm text-muted">{t("roleCantOpen", { role: roleInfo[me.staffRole].label })}</p>
                ) : route.userId ? (
                  <UserPage key={route.userId} id={route.userId} />
                ) : (
                  <Section id={route.section} docSlug={route.docSlug} />
                )}
              </div>
            </div>
          </main>
        </div>
        <CommandPalette open={palette} onClose={() => setPalette(false)} />
      </div>
    </ConsoleProvider>
  );
}

/** The console's menu: the pages used every day, then the ones for running the service, and who is signed in. */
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
      <div className="flex h-16 shrink-0 items-center gap-2.5 px-6 pt-2">
        <LogoLockup height={18} />
        <span className="text-sm text-muted">{t("admin")}</span>
      </div>
      <nav aria-label={t("adminSections")} className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
        {SECTION_GROUPS.map((g) => {
          const sections = g.sections.filter((s) => c.can(SECTION_PERMISSION[s]));
          if (!sections.length) return null;
          return (
            <div key={g.id} className="mb-7">
              {g.id === "manage" && <p className="px-3 pb-1 text-sm text-muted">{nav("manage")}</p>}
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
                  className="block rounded-lg px-3 py-1.5 text-[15px] text-muted transition-colors hover:text-foreground aria-[current=page]:bg-surface aria-[current=page]:font-medium aria-[current=page]:text-foreground max-md:py-2.5"
                >
                  {nav("section", { id: s })}
                </a>
              ))}
            </div>
          );
        })}
        <button type="button" onClick={onSearch} aria-keyshortcuts="Meta+K Control+K" className="flex w-full items-center rounded-lg px-3 py-1.5 text-[15px] text-muted hover:text-foreground max-md:py-2.5">
          {t("search")}
          <kbd className="ml-auto font-sans text-sm max-md:hidden">{t("k")}</kbd>
        </button>
      </nav>
      <div className="px-3 pb-4">
        <a href={productUrl("/app")} className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[15px] text-muted hover:text-foreground max-md:py-2.5">
          {t("openProduct")}
          <ArrowUpRightIcon size={14} />
        </a>
        <div className="mt-2 flex items-center gap-2.5 pl-3">
          <a href={productUrl("/account")} title={t("yourAccount")} className="flex min-w-0 flex-1 items-center gap-2.5 max-md:min-h-11">
            <Avatar id={me.id} size={28} />
            <span className="min-w-0">
              <span className="block truncate text-sm">{me.name || me.email}</span>
              <span className="block truncate text-xs text-muted">{roleLabel}</span>
            </span>
          </a>
          <button type="button" onClick={onSignOut} aria-label={t("signOut")} title={t("signOut")} className="flex size-9 shrink-0 items-center justify-center rounded-lg text-muted hover:text-foreground max-md:size-11">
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
    case "installs":
      return <Installs />;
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
