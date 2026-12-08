import type { Permission } from "@/lib/accounts/permissions";

/**
 * The admin console's addresses (docs/product/admin.md#sections-and-links). Every section and account has its own URL
 * that can be bookmarked and shared between staff: `/admin/users/<id>` on one host, and
 * `admin.<domain>/users/<id>` on the console's own host, where the proxy rewrites it to the same page.
 */

export const SECTION_IDS = ["overview", "analytics", "users", "staff", "invites", "reports", "audit", "system", "docs", "settings"] as const;
export type SectionId = (typeof SECTION_IDS)[number];

/** What a staff member needs to open each section (the API checks it again for every call). */
export const SECTION_PERMISSION: Record<SectionId, Permission> = {
  overview: "overview.view",
  analytics: "analytics.view",
  users: "users.view",
  reports: "reports.view",
  invites: "invites.view",
  audit: "audit.view",
  staff: "staff.manage",
  system: "system.view",
  settings: "settings.view",
  docs: "docs.view",
};

/** The console's sidebar: sections in groups, in order. Names come from the `admin.nav` messages. */
export const SECTION_GROUPS: readonly { id: "insights" | "people" | "trust" | "platform"; sections: readonly SectionId[] }[] = [
  { id: "insights", sections: ["overview", "analytics"] },
  { id: "people", sections: ["users", "staff", "invites"] },
  { id: "trust", sections: ["reports", "audit"] },
  { id: "platform", sections: ["system", "docs", "settings"] },
];

export interface ConsoleRoute {
  section: SectionId;
  /** An account's own page under Users. */
  userId?: string;
  /** A docs page's editor under Docs (docs/product/docs-site.md#the-admin-console). */
  docSlug?: string;
}

const isSection = (s: string): s is SectionId => (SECTION_IDS as readonly string[]).includes(s);

/** The route for the path segments after the console's base (`[]` is the overview); null for no such page. */
export function parseConsolePath(segments: string[]): ConsoleRoute | null {
  const [first, second, ...rest] = segments.map((s) => decodeURIComponent(s));
  if (first === undefined) return { section: "overview" };
  if (!isSection(first) || first === "overview" || rest.length) return null;
  if (second === undefined) return { section: first };
  if (first === "docs") return /^[a-z0-9-]{1,80}$/.test(second) ? { section: "docs", docSlug: second } : null;
  return first === "users" && /^[\w-]{1,80}$/.test(second) ? { section: "users", userId: second } : null;
}

/** The path of a route under the console's base (`""` on the console's own host, `/admin` on one host). */
export function consolePath(base: string, route: ConsoleRoute): string {
  if (route.section === "overview") return base || "/";
  const sub = route.userId ?? route.docSlug;
  return `${base}/${route.section}${sub ? `/${encodeURIComponent(sub)}` : ""}`;
}

/** The route of a full pathname (`/admin/users/x` or `/users/x`) for a base; null when it isn't one. */
export function routeOfPathname(base: string, pathname: string): ConsoleRoute | null {
  if (base && pathname !== base && !pathname.startsWith(`${base}/`)) return null;
  return parseConsolePath(pathname.slice(base.length).split("/").filter(Boolean));
}

/** On the console's own host: the page a section path is served from (`/users/x` -> `/admin/users/x`), or null. */
export function consoleRewrite(pathname: string): string | null {
  const first = pathname.split("/")[1] ?? "";
  return isSection(first) && first !== "overview" ? `/admin${pathname}` : null;
}
