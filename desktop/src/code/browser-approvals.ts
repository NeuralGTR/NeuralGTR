/**
 * The agent on websites (docs/product/code.md#the-agent-on-websites): which sites it may use and which clicks are asked
 * about every time. The page rules are the browser extension's (web/src/lib/browser/policy.ts), with "ask on new sites"
 * always on and reading asked about too: these pages are signed in as the user. Every question is a native dialog.
 */

import { needsAsk, refusal, siteOf, type Use } from "@/lib/browser/policy";

import { accountService } from "../account.js";
import { appLocale } from "../app-locale.js";
import { translator } from "../i18n.js";
import { askNative, plain } from "./browser-dialogs.js";
import { allowAlways, alwaysAllowed, forgetSites, projectsWithSites } from "./browser-store.js";
import { hideTokens, siteLabel } from "./browser-web-rules.js";
import { ToolError } from "./rules.js";

const t = translator("desktop.browser", appLocale);

export interface Asking {
  id: string;
  name?: string;
  /** A session's own git worktree of this project: it uses the sites the project was allowed. */
  worktreeOf?: string;
}
const owner = (p: Asking) => p.worktreeOf ?? p.id;

/** Sites allowed until the app quits, and when a site was last refused, by `project site`. */
const forNow = new Set<string>();
const refused = new Map<string, number>();
/** A site the user said no to isn't asked about again this soon, so an agent can't wear them down. */
const QUIET_MS = 60_000;
const key = (p: Asking, site: string) => `${owner(p)} ${site}`;

export const siteAllowed = (p: Asking, url: string): boolean => {
  const site = siteOf(url);
  return !!site && (forNow.has(key(p, site)) || alwaysAllowed(owner(p)).includes(site));
};

/** Why the agent may not use a page whatever the user answers, or null: not a web page, a store, NeuralGTR's own app. */
export const siteRefusal = (url: string, use: Use): string | null => refusal(url, { apps: [accountService()], blocked: [], use });

/** Lets the agent go on with the site at `url`, asking the user the first time. Throws when it may not. */
export async function requireSite(p: Asking, url: string, use: Use): Promise<void> {
  const no = siteRefusal(url, use);
  const site = siteOf(url);
  if (no || !site) throw new ToolError(no ?? "That isn't a web address.");
  const ask = () => needsAsk(site, { allowed: siteAllowed(p, url) ? [site] : [], askEvery: false, askNewSites: true, looking: false });
  if (!ask()) return;
  const denied = `The user didn't allow you to use ${siteLabel(url)}. Don't try another way to it; go on without it or ask them.`;
  if (Date.now() - (refused.get(key(p, site)) ?? -Infinity) < QUIET_MS) throw new ToolError(denied);
  const answer = await askNative({
    message: t("siteTitle", { site: plain(site, 200) }),
    detail: t("siteDetail", { project: plain(p.name ?? ""), url: plain(hideTokens(url), 300) }),
    buttons: [t("allowForNow"), t("allowAlways"), t("dontAllow")],
    still: ask,
  });
  // Answered meanwhile, by the same question asked by a call before this one.
  if (!ask()) return;
  if (answer === 0) forNow.add(key(p, site));
  else if (answer === 1) allowAlways(owner(p), site);
  else {
    refused.set(key(p, site), Date.now());
    throw new ToolError(denied);
  }
}

/** Asks about one click or Enter that may buy, send, delete or agree. Never remembered. */
export async function requireAction(p: Asking, url: string, what: { press: "click" | "enter"; label: string; text?: string }): Promise<void> {
  const label = plain(what.label, 160) || t("noLabel");
  const site = plain(siteLabel(url), 200);
  const answer = await askNative({
    message: what.press === "click" ? t("clickTitle", { label, site }) : t("enterTitle", { label, site }),
    detail: what.text ? t("enterDetail", { project: plain(p.name ?? ""), text: plain(what.text, 600) }) : t("actionDetail", { project: plain(p.name ?? "") }),
    buttons: [t("doIt"), t("dontDoIt")],
  });
  if (answer !== 0) throw new ToolError("The user didn't allow this step. Don't try another way to it; ask them what to do instead.");
}

/** The sites agents may use, for the panel's and Settings' lists: this project's, or every project's. */
export function allowedSites(p?: Asking): { site: string; always: boolean; project: string }[] {
  const now = [...forNow].map((k) => ({ project: k.slice(0, k.indexOf(" ")), site: k.slice(k.indexOf(" ") + 1) }));
  const projects = p ? [owner(p)] : [...new Set([...projectsWithSites(), ...now.map((n) => n.project)])];
  return projects.flatMap((project) => {
    const always = alwaysAllowed(project);
    const rest = now.filter((n) => n.project === project && !always.includes(n.site));
    return [...always.map((site) => ({ site, always: true, project })), ...rest.map(({ site }) => ({ site, always: false, project }))].sort((a, b) => a.site.localeCompare(b.site));
  });
}

/** Takes a site back, a whole project's (it was removed), or every one (the browser's data was cleared). */
export function forgetApprovals(p?: Asking, site?: string): void {
  const project = p && owner(p);
  for (const k of [...forNow]) if (!project || k === `${project} ${site}` || (!site && k.startsWith(`${project} `))) forNow.delete(k);
  forgetSites(project, site);
}
