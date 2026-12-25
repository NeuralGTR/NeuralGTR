/** What stands under a reply that searched the web, in words: the sites it is based on, and what to check it against. */

import { formatter, translator } from "@/lib/i18n/core";
import type { SearchSource } from "@/types/chat";

import { repeatedItems, unverifiedFigures, unverifiedNames, type UnverifiedFigure } from "./verify";

/** A page's site, without its "www.". */
export function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** "bbc.co.uk, nasa.gov, esa.int +4": the first three sites, and how many more sources there are. */
export function sourceSites(list: readonly Pick<SearchSource, "url">[]): string {
  const sites = [...new Set(list.map((s) => siteOf(s.url)))].slice(0, 3);
  return `${formatter().list(sites, "unit")}${list.length > sites.length ? ` +${list.length - sites.length}` : ""}`;
}

/** "3.92 and Sam Walton [3]; 18th [5]": figures and names grouped by the sources their sentence cites. */
function describe(items: UnverifiedFigure[], and: (xs: string[]) => string): string {
  const groups = new Map<string, string[]>();
  for (const { figure, cited } of items) {
    const key = cited.map((n) => `[${n}]`).join("");
    groups.set(key, [...(groups.get(key) ?? []), figure]);
  }
  return [...groups].map(([cites, figs]) => `${and(figs)} ${cites}`).join("; ");
}

export interface SourceNotes {
  /** Some of its figures or names are not in the sources it cites (verify.ts): the model may have mixed up sources or made them up. */
  unverified?: string;
  /** Its list names the same item more than once. */
  repeated?: string;
}

export function sourceNotes(content: string, sources: SearchSource[]): SourceNotes {
  const t = translator("chat");
  const and = (xs: string[]) => formatter().list(xs, "and");
  const unverified = [...unverifiedFigures(content, sources), ...unverifiedNames(content, sources)];
  const repeated = repeatedItems(content);
  return {
    ...(unverified.length ? { unverified: t("searchSources.notFoundInThe", { describe: describe(unverified, and) }) } : {}),
    ...(repeated.length ? { repeated: t("searchSources.listedMoreThanOnce", { and: and(repeated) }) } : {}),
  };
}
