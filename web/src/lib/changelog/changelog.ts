/**
 * The public changelog (docs/product/web.md#changelog): NeuralGTR's GitHub Releases, checked where they enter
 * (`parseReleases`), with their addresses, a plain-text summary of each release's notes, and the RSS and Atom feeds.
 * The fetch itself is server-only (lib/server/changelog.ts).
 */

import type { MetadataRoute } from "next";

import { translator } from "@/lib/i18n/core";
import { SOURCE_URL } from "@/lib/site";
import { absoluteUrl } from "@/lib/site-url";

/** One published release, as the pages use it. */
export interface Release {
  /** The git tag, e.g. `v0.2.0`; also the page's address (`/changelog/v0.2.0`). */
  tag: string;
  /** The release's title on GitHub, or its tag when it has none. */
  title: string;
  /** When it was published, YYYY-MM-DD (UTC). */
  date: string;
  /** The same to the second, in seconds since 1970. */
  published: number;
  /** The release notes as written on GitHub (Markdown); may be empty. */
  notes: string;
  /** The release on GitHub. */
  url: string;
  prerelease: boolean;
  /** The release's files (the packages), each with its download address on GitHub; the desktop app's update feed reads them. */
  assets: ReleaseAsset[];
}

export interface ReleaseAsset {
  name: string;
  /** `https://github.com/<owner>/<repo>/releases/download/...`, the only kind kept. */
  url: string;
  /** The file's SHA-256 in hex, where GitHub says. */
  sha256?: string;
  /** How often GitHub has served it, where GitHub says. */
  downloads?: number;
}

/** Tags that are safe as one path segment. Releases with any other tag are left out. */
const TAG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const ISO = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/**
 * GitHub's `GET /repos/{owner}/{repo}/releases` reply → the releases to show, newest first. Drafts, releases without
 * a publish date, tags that can't be a path segment and links that aren't GitHub's are dropped; a reply that isn't a
 * list is an error.
 */
export function parseReleases(json: unknown): Release[] {
  if (!Array.isArray(json)) throw new Error("GitHub releases: expected a list");
  const out: Release[] = [];
  for (const r of json as Record<string, unknown>[]) {
    if (!r || typeof r !== "object" || r.draft === true) continue;
    const tag = str(r.tag_name);
    const at = str(r.published_at) ?? "";
    const date = ISO.exec(at)?.[1];
    const url = str(r.html_url);
    if (!tag || !TAG.test(tag) || !date || !url?.startsWith("https://github.com/")) continue;
    if (out.some((x) => x.tag === tag)) continue;
    const assets: ReleaseAsset[] = [];
    for (const a of Array.isArray(r.assets) ? (r.assets as Record<string, unknown>[]) : []) {
      const name = str(a?.name);
      const href = str(a?.browser_download_url);
      const sha256 = /^sha256:([0-9a-f]{64})$/.exec(str(a?.digest) ?? "")?.[1];
      if (name && href?.startsWith("https://github.com/") && a.state === "uploaded") assets.push({ name, url: href, ...(sha256 ? { sha256 } : {}), ...(Number.isInteger(a.download_count) ? { downloads: a.download_count as number } : {}) });
    }
    out.push({ tag, title: str(r.name)?.trim() || tag, date, published: Math.floor(Date.parse(at) / 1000), notes: str(r.body)?.trim() ?? "", url, prerelease: r.prerelease === true, assets });
  }
  return out.sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1));
}

/** The repository's owner and name, from SOURCE_URL; undefined while the site links no repository. */
export function sourceRepo(source: string | null = SOURCE_URL): { owner: string; repo: string } | undefined {
  const m = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(source ?? "");
  return m ? { owner: m[1], repo: m[2] } : undefined;
}

/** Where the releases live on GitHub, for the page's links; undefined while the site links no repository. */
export function releasesUrl(source: string | null = SOURCE_URL): string | undefined {
  const repo = sourceRepo(source);
  return repo && `https://github.com/${repo.owner}/${repo.repo}/releases`;
}

export const releasePath = (r: Release) => `/changelog/${encodeURIComponent(r.tag)}`;

/** The newest stable release, which the list marks **Latest** (GitHub's own rule: not a pre-release). */
export const latestRelease = (releases: Release[]) => releases.find((r) => !r.prerelease);

/** Markdown → plain text, enough for a summary, a feed and JSON-LD: no markup, links as their text. */
export function plainText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^[ \t]{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, "")
    .replace(/(\*\*|__|\*|_|`|~~)/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A release's notes in one or two sentences: the first paragraph that isn't a heading, cut at a word near `max`. */
export function summaryOf(r: Release, max = 200): string {
  const para = r.notes
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p && !/^\s{0,3}#/.test(p) && !p.startsWith("```"));
  const text = plainText(para ?? "").replace(/\s+/g, " ");
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max * 0.6)).replace(/[\s,.;:–-]+$/, "")}…`;
}

/** A YYYY-MM-DD date as a timestamp at midnight UTC. */
export const dateTime = (d: string) => new Date(`${d}T00:00:00Z`);

/** Every release's address with its date, for the sitemap (app/sitemap.ts). */
export function changelogSitemap(releases: Release[]): MetadataRoute.Sitemap {
  return releases.map((r) => ({ url: absoluteUrl(releasePath(r)), lastModified: dateTime(r.date), changeFrequency: "yearly", priority: 0.5 }));
}

const escapeXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** A release in a feed: its summary, or a line saying where the notes are when it has none. */
function feedText(r: Release): string {
  return summaryOf(r, 400) || translator("changelog")("feedNoNotes", { tag: r.tag });
}

export const FEED_PATHS = { rss: "/changelog/rss.xml", atom: "/changelog/atom.xml" } as const;

/** When the feed last changed: the newest release, or the epoch when there is none yet. */
const feedUpdated = (releases: Release[]) => dateTime(releases[0]?.date ?? "1970-01-01");

/** RSS 2.0, newest first: each release's summary and a link to its page. */
export function rssFeed(releases: Release[]): string {
  const t = translator("changelog");
  const items = releases.map((r) => {
    const url = absoluteUrl(releasePath(r));
    return [
      "<item>",
      `<title>${escapeXml(r.title)}</title>`,
      `<link>${escapeXml(url)}</link>`,
      `<guid isPermaLink="true">${escapeXml(url)}</guid>`,
      `<pubDate>${dateTime(r.date).toUTCString()}</pubDate>`,
      `<description>${escapeXml(feedText(r))}</description>`,
      "</item>",
    ].join("");
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "<channel>",
    `<title>${escapeXml(t("feedTitle"))}</title>`,
    `<link>${escapeXml(absoluteUrl("/changelog"))}</link>`,
    `<description>${escapeXml(t("metaDescription"))}</description>`,
    "<language>en</language>",
    `<lastBuildDate>${feedUpdated(releases).toUTCString()}</lastBuildDate>`,
    `<atom:link href="${escapeXml(absoluteUrl(FEED_PATHS.rss))}" rel="self" type="application/rss+xml"/>`,
    ...items,
    "</channel>",
    "</rss>",
    "",
  ].join("\n");
}

/** Atom 1.0, newest first: each release's summary and a link to its page. */
export function atomFeed(releases: Release[]): string {
  const t = translator("changelog");
  const items = releases.map((r) => {
    const url = absoluteUrl(releasePath(r));
    const stamp = dateTime(r.date).toISOString();
    return [
      "<entry>",
      `<id>${escapeXml(url)}</id>`,
      `<title>${escapeXml(r.title)}</title>`,
      `<link rel="alternate" type="text/html" href="${escapeXml(url)}"/>`,
      `<published>${stamp}</published>`,
      `<updated>${stamp}</updated>`,
      `<summary>${escapeXml(feedText(r))}</summary>`,
      "</entry>",
    ].join("");
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">',
    `<id>${escapeXml(absoluteUrl("/changelog"))}</id>`,
    `<title>${escapeXml(t("feedTitle"))}</title>`,
    `<subtitle>${escapeXml(t("metaDescription"))}</subtitle>`,
    `<updated>${feedUpdated(releases).toISOString()}</updated>`,
    `<link rel="self" type="application/atom+xml" href="${escapeXml(absoluteUrl(FEED_PATHS.atom))}"/>`,
    `<link rel="alternate" type="text/html" href="${escapeXml(absoluteUrl("/changelog"))}"/>`,
    "<author><name>NeuralGTR</name></author>",
    `<icon>${escapeXml(absoluteUrl("/icon.png"))}</icon>`,
    ...items,
    "</feed>",
    "",
  ].join("\n");
}
