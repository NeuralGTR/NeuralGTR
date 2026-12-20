/**
 * The people who have worked on NeuralGTR, as the website's /contributors page shows them (docs/product/web.md#contributors):
 * GitHub's contributors list for the repository, checked where it enters (`parseContributors`). The fetch itself is
 * server-only (lib/server/contributors.ts).
 */

/** One person whose commits are in the repository's main branch. */
export interface Contributor {
  /** Their GitHub username. */
  login: string;
  /** Their profile on GitHub, `https://github.com/<login>`. */
  url: string;
  /** Their GitHub picture, always on GitHub's avatar host, at the size asked for (`avatarUrl`). */
  avatar: string;
  /** How many of their commits are in the main branch. */
  commits: number;
}

/** GitHub usernames: letters, digits and single hyphens, at most 39 characters. Anything else is left out. */
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

/** A GitHub picture at `px` pixels, built from the account's numeric id so no address from the reply is used as is. */
export const avatarUrl = (id: number, px: number) => `https://avatars.githubusercontent.com/u/${id}?s=${px}&v=4`;

/** The picture size the page asks GitHub for: twice its largest shown size, for sharp pictures on high-density screens. */
export const AVATAR_PX = 160;

/**
 * GitHub's `GET /repos/{owner}/{repo}/contributors` reply → the people to show, most commits first. Bots (the
 * `Bot` type, or a `[bot]` name) and entries with an invalid username, id or count are left out; a reply that isn't
 * a list is an error.
 */
export function parseContributors(json: unknown): Contributor[] {
  if (!Array.isArray(json)) throw new Error("GitHub contributors: expected a list");
  const out: Contributor[] = [];
  for (const c of json as Record<string, unknown>[]) {
    if (!c || typeof c !== "object" || c.type !== "User") continue;
    const login = typeof c.login === "string" ? c.login : "";
    const id = c.id;
    const commits = c.contributions;
    if (!LOGIN.test(login) || !Number.isSafeInteger(id) || (id as number) <= 0 || !Number.isSafeInteger(commits) || (commits as number) <= 0) continue;
    if (out.some((x) => x.login.toLowerCase() === login.toLowerCase())) continue;
    out.push({ login, url: `https://github.com/${login}`, avatar: avatarUrl(id as number, AVATAR_PX), commits: commits as number });
  }
  return out.sort((a, b) => b.commits - a.commits || a.login.localeCompare(b.login));
}
