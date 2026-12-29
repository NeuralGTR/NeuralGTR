/**
 * Site and app analytics (docs/product/analytics.md): what a browser may report, checked where it enters the server.
 * Shared by the beacon in the page (lib/analytics/client.ts) and the collect route, so both agree on one format.
 *
 * Only counts: a path (ids in it replaced), where the visit came from, and app events from a closed list whose
 * properties are themselves from closed lists. Never message text, never a query string other than `utm_*`, never
 * an account id.
 */

export type BeaconKind = "pageview" | "leave" | "event" | "vital";
export type Area = "site" | "docs" | "app";

/**
 * App events and their allowed properties. A property's value must be one of the listed words, so free text
 * (a model's name, a prompt, a file) can never reach the table through an event.
 */
export const APP_EVENTS = {
  chat_started: { provider: ["hosted", "own", "local"] },
  code_session_started: {},
  voice_started: {},
  web_search: { mode: ["on", "auto", "research"] },
  signup: { method: ["password"] },
  /** A desktop download link on the website (`/download/<package>`), by system. */
  download: { system: ["mac", "windows", "linux"] },
} as const satisfies Record<string, Record<string, readonly string[]>>;

export type AppEvent = keyof typeof APP_EVENTS;
export type EventProps<E extends AppEvent> = { [K in keyof (typeof APP_EVENTS)[E]]?: (typeof APP_EVENTS)[E][K] extends readonly (infer V)[] ? V : never };

/** Core Web Vitals and the two timings that explain them (https://web.dev/articles/vitals). */
export const VITALS = ["LCP", "INP", "CLS", "FCP", "TTFB"] as const;
export type Vital = (typeof VITALS)[number];

/** The web.dev thresholds: at or under `good` is good, over `poor` is poor (CLS has no unit, the rest are ms). */
export const VITAL_THRESHOLDS: Record<Vital, { good: number; poor: number }> = {
  LCP: { good: 2500, poor: 4000 },
  INP: { good: 200, poor: 500 },
  CLS: { good: 0.1, poor: 0.25 },
  FCP: { good: 1800, poor: 3000 },
  TTFB: { good: 800, poor: 1800 },
};

export const UTM_KEYS = ["source", "medium", "campaign"] as const;

/** What the page sends: short keys, since it goes out on every page. */
export interface Beacon {
  kind: BeaconKind;
  path: string;
  /** `document.referrer` on a pageview. */
  referrer: string;
  /** Pageview: `utm_source`, `utm_medium`, `utm_campaign` (or `ref`) from the address. */
  utm: Partial<Record<(typeof UTM_KEYS)[number], string>>;
  /** Event or vital name. */
  name: string;
  /** Leave: ms the page was visible. Vital: its value. */
  value: number | null;
  props: Record<string, string>;
  /** Screen width in CSS pixels. */
  width: number;
  language: string;
}

const MAX_PATH = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Readable words joined by hyphens, as page slugs are (`install-on-windows-11`): never an id. */
const SLUG = /^[a-z0-9]{1,15}(-[a-z0-9]{1,15})+$/;
const isIdSegment = (s: string) =>
  UUID.test(s) || (/^[\w.~-]+$/.test(s) && !SLUG.test(s) && (s.length >= 24 || (s.length >= 16 && /\d/.test(s))));
/** Pages whose next segment is a secret (a share link's token), whatever it looks like. */
const SECRET_PARENTS = new Set(["share", "pair", "link"]);

/**
 * A path as it is stored: no query or fragment, at most 300 characters, and every segment that looks like an id or a
 * token (long, random, with a digit; or a UUID) replaced with `:id`. Share links and sign-in links carry secrets in
 * their paths, and one chat's id says nothing a count needs.
 */
export function cleanPath(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.startsWith("/")) return null;
  const path = raw.split(/[?#]/)[0].slice(0, MAX_PATH);
  const parts = path.split("/").map((s, i, all) => {
    if (i > 0 && SECRET_PARENTS.has(all[i - 1]) && s) return ":id";
    let seg = s;
    try {
      seg = decodeURIComponent(s);
    } catch {
      return ":id";
    }
    return isIdSegment(seg) ? ":id" : s;
  });
  const out = parts.join("/").replace(/\/+$/, "") || "/";
  return /^[\x21-\x7e]*$/.test(out) ? out : null;
}

/** A referrer as its host and path, with no query (search terms and tokens live there). Empty for none or our own host. */
export function cleanReferrer(raw: unknown, ownHost: string): { host: string; url: string } {
  if (typeof raw !== "string" || !raw) return { host: "", url: "" };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { host: "", url: "" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { host: "", url: "" };
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  if (!host || host === ownHost.toLowerCase().replace(/^www\./, "").split(":")[0]) return { host: "", url: "" };
  return { host: host.slice(0, 120), url: `${host}${cleanPath(u.pathname) ?? ""}`.slice(0, 300) };
}

const word = (v: unknown, max = 80) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Checks a beacon from the page. Null when it isn't one we take (unknown kind, event or property, a bad path). */
export function parseBeacon(raw: unknown): Beacon | null {
  if (!raw || typeof raw !== "object") return null;
  const b = raw as Record<string, unknown>;
  const kind = b.k;
  if (kind !== "pageview" && kind !== "leave" && kind !== "event" && kind !== "vital") return null;
  const path = cleanPath(b.p);
  if (!path) return null;
  const num = typeof b.v === "number" && Number.isFinite(b.v) && b.v >= 0 ? b.v : null;
  const width = typeof b.w === "number" && Number.isFinite(b.w) ? Math.max(0, Math.min(10_000, Math.round(b.w))) : 0;
  const language = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/.test(word(b.l, 16)) ? word(b.l, 16) : "";
  const base: Beacon = { kind, path, referrer: "", utm: {}, name: "", value: null, props: {}, width, language };

  if (kind === "pageview") {
    const utm: Beacon["utm"] = {};
    const raw = (b.u && typeof b.u === "object" ? b.u : {}) as Record<string, unknown>;
    for (const k of UTM_KEYS) {
      const v = word(raw[k]).toLowerCase();
      if (v) utm[k] = v;
    }
    return { ...base, referrer: word(b.r, 500), utm };
  }
  if (kind === "leave") return num === null || num > 86_400_000 ? null : { ...base, value: Math.round(num) };
  if (kind === "vital") {
    const name = VITALS.find((v) => v === b.n);
    return name && num !== null ? { ...base, name, value: num } : null;
  }
  const name = b.n;
  if (typeof name !== "string" || !Object.hasOwn(APP_EVENTS, name)) return null;
  const allowed = APP_EVENTS[name as AppEvent] as Record<string, readonly string[]>;
  const props: Record<string, string> = {};
  const given = (b.o && typeof b.o === "object" ? b.o : {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(given)) {
    if (!Object.hasOwn(allowed, k) || typeof v !== "string" || !allowed[k].includes(v)) return null;
    props[k] = v;
  }
  return { ...base, name, props };
}

/** Which part of NeuralGTR a page belongs to: the docs host, the app (`/app`), or the website. */
export function areaOf(path: string, docsHost: boolean): Area {
  if (docsHost) return "docs";
  return path === "/app" || path.startsWith("/app/") ? "app" : "site";
}

/** Device class from the screen width the page reported (the usual breakpoints), or the user agent when there is none. */
export function deviceOf(width: number, ua: string): "desktop" | "tablet" | "mobile" {
  if (width > 0) return width < 640 ? "mobile" : width < 1024 ? "tablet" : "desktop";
  if (/iPad|Tablet/i.test(ua)) return "tablet";
  return /Mobi|Android|iPhone/i.test(ua) ? "mobile" : "desktop";
}

/** Browser and system names from a user agent: names only, never versions or the full string. */
export function parseUserAgent(ua: string): { browser: string; os: string } {
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /SamsungBrowser/.test(ua)
        ? "Samsung Internet"
        : /Firefox\/|FxiOS/.test(ua)
          ? "Firefox"
          : /Electron\//.test(ua)
            ? "Electron"
            : /Chrome\/|CriOS/.test(ua)
              ? "Chrome"
              : /Safari\//.test(ua)
                ? "Safari"
                : "Other";
  const os = /Windows/.test(ua)
    ? "Windows"
    : /iPhone|iPad|iPod/.test(ua)
      ? "iOS"
      : /Android/.test(ua)
        ? "Android"
        : /Mac OS X|Macintosh/.test(ua)
          ? "macOS"
          : /CrOS/.test(ua)
            ? "ChromeOS"
            : /Linux/.test(ua)
              ? "Linux"
              : "Other";
  return { browser, os };
}

/** Crawlers, previews and headless browsers: their visits aren't people's, so they're not counted. */
export const isBot = (ua: string) =>
  !ua || /bot|crawl|spider|slurp|preview|fetch|headless|lighthouse|pagespeed|monitor|curl|wget|python|httpclient|axios|node-fetch|go-http/i.test(ua);
