"use client";

import { createContext, useContext, type MouseEvent, type ReactNode } from "react";

import { can as roleCan, type Permission } from "@/lib/accounts/permissions";
import type { PublicUser } from "@/lib/accounts/types";
import { consolePath, type ConsoleRoute } from "@/lib/admin-routes";

/** What every console section needs: who is signed in, what they may do, and how to move around. */
export interface Console {
  me: PublicUser;
  /** The console's base path: "" on its own host, "/admin" on one host. */
  base: string;
  can: (p: Permission) => boolean;
  go: (route: ConsoleRoute) => void;
  href: (route: ConsoleRoute) => string;
  /** A link into the product (reset links, invites, account), on its own host when the console has one. */
  productUrl: (path: string) => string;
}

const Ctx = createContext<Console | null>(null);

export function ConsoleProvider({ value, children }: { value: Console; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useConsole(): Console {
  const c = useContext(Ctx);
  if (!c) throw new Error("useConsole outside the admin console");
  return c;
}

export function makeConsole(me: PublicUser, base: string, productOrigin: string, go: (r: ConsoleRoute) => void): Console {
  return {
    me,
    base,
    can: (p) => roleCan(me.staffRole, p),
    go,
    href: (r) => consolePath(base, r),
    productUrl: (path) => `${productOrigin || (typeof window === "undefined" ? "" : window.location.origin)}${path}`,
  };
}

/** A real link (bookmarkable, opens in a new tab with a modifier key) that moves within the console. */
export function ConsoleLink({ to, className, children, title }: { to: ConsoleRoute; className?: string; children: ReactNode; title?: string }) {
  const c = useConsole();
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    c.go(to);
  };
  return (
    <a href={c.href(to)} onClick={onClick} className={className} title={title}>
      {children}
    </a>
  );
}
