/**
 * Links that open Settings on one of its sections (docs/product/accounts.md#in-settings): `/app?settings=security`.
 * `/account?section=security`, the account page's address before it moved into Settings, redirects there: emails
 * already sent, installed desktop apps and Google round trips use it.
 */

/** Settings' sections about the signed-in account; they don't show for guests. */
export const ACCOUNT_SECTIONS = ["profile", "security", "devices", "usage"] as const;
export type AccountSection = (typeof ACCOUNT_SECTIONS)[number];
export const isAccountSection = (v: string): v is AccountSection => (ACCOUNT_SECTIONS as readonly string[]).includes(v);

/** What an account address may open: its own sections, and Your data (export and delete the account). */
export type LinkedSection = AccountSection | "data";

/** What a Google round trip did, said once on arrival. */
const GOOGLE_RESULTS = ["linked", "unlinked", "reauth"] as const;
export type GoogleResult = (typeof GOOGLE_RESULTS)[number];

export interface SettingsLink {
  section: LinkedSection;
  google: GoogleResult | null;
}

const sectionOf = (v: string | null): LinkedSection | null => (v !== null && (v === "data" || isAccountSection(v)) ? v : null);
const googleOf = (v: string | null): GoogleResult | null => GOOGLE_RESULTS.find((g) => g === v) ?? null;

/** Where an old `/account` address goes; an unknown section opens the profile. */
export function accountRedirect(search: URLSearchParams): string {
  const google = googleOf(search.get("google"));
  return `/app?settings=${sectionOf(search.get("section")) ?? "profile"}${google ? `&google=${google}` : ""}`;
}

/** The section the app's address asks for, or null. */
export function settingsLink(search: string): SettingsLink | null {
  const p = new URLSearchParams(search);
  const section = sectionOf(p.get("settings"));
  return section && { section, google: googleOf(p.get("google")) };
}

/** The same address without the request, once it has been followed, so a reload doesn't open Settings again. */
export function withoutSettingsLink(href: string): string {
  const u = new URL(href);
  u.searchParams.delete("settings");
  u.searchParams.delete("google");
  return `${u.pathname}${u.search}${u.hash}`;
}
