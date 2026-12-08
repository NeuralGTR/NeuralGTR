/**
 * Whether this browser is counted (docs/product/analytics.md#turning-it-off). Analytics are on by default; a person
 * turns them off in Settings → Your data or the website's footer, which sets `CHOICE_COOKIE` to `off`. A browser that
 * sends Global Privacy Control (`Sec-GPC: 1`, `navigator.globalPrivacyControl`) is treated as off without asking.
 */

/** `off` when the person turned analytics off. Readable by the page (the beacon checks it before sending anything). */
export const CHOICE_COOKIE = "ngtr_analytics";
/** The random visitor id: httpOnly, set by the server on the first counted page, never extended (13 months). */
export const VISITOR_COOKIE = "ngtr_vid";
/** 13 months, the longest an audience-measurement cookie may last (CNIL). The choice lasts as long. */
export const COOKIE_MAX_AGE_S = 395 * 86_400;

/**
 * The Domain for the choice cookie, so one choice covers the website, the app and the docs host: the site's own host
 * when the request's host is it or one of its subdomains; null (this host only) otherwise, e.g. on localhost.
 */
export function choiceDomain(requestHost: string, siteHost: string): string | null {
  const h = requestHost.toLowerCase().split(":")[0];
  const site = siteHost.toLowerCase().split(":")[0].replace(/^www\./, "");
  if (!site.includes(".") || site === "localhost") return null;
  return h === site || h.endsWith(`.${site}`) ? site : null;
}

/** Whether a Cookie header turned analytics off. */
export function choiceOff(cookieHeader: string | null | undefined): boolean {
  return (cookieHeader ?? "").split(";").some((c) => c.trim() === `${CHOICE_COOKIE}=off`);
}
