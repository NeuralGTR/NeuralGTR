import { describe, expect, it } from "vitest";

import { AVATAR_PX, parseContributors } from "./contributors";

/**
 * Contracts of /contributors (docs/product/web.md#contributors): GitHub's contributors reply is checked where it
 * enters. Only people are shown, most commits first, and every address is built from checked values, never taken from
 * the reply. The entries are shaped like GitHub's `GET /repos/{owner}/{repo}/contributors` reply.
 */

const entry = (login: string, id: number, contributions: number, type = "User") => ({
  login,
  id,
  contributions,
  type,
  avatar_url: `https://avatars.githubusercontent.com/u/${id}?v=4`,
  html_url: `https://github.com/${login}`,
  site_admin: false,
});

describe("parseContributors", () => {
  it("keeps people, most commits first, with addresses built from their id and name", () => {
    const people = parseContributors([entry("ada", 7, 3), entry("grace-h", 42, 508)]);
    expect(people).toEqual([
      { login: "grace-h", url: "https://github.com/grace-h", avatar: `https://avatars.githubusercontent.com/u/42?s=${AVATAR_PX}&v=4`, commits: 508 },
      { login: "ada", url: "https://github.com/ada", avatar: `https://avatars.githubusercontent.com/u/7?s=${AVATAR_PX}&v=4`, commits: 3 },
    ]);
  });

  it("leaves out bots", () => {
    expect(parseContributors([entry("dependabot[bot]", 1, 90, "Bot"), entry("renovate", 2, 40, "Bot"), entry("ada", 7, 3)]).map((p) => p.login)).toEqual(["ada"]);
  });

  it("leaves out entries whose name, id or count isn't valid, and never uses the reply's own links", () => {
    const hostile = { ...entry("ada", 7, 3), avatar_url: "https://evil.example/a.png", html_url: "https://evil.example/" };
    const people = parseContributors([
      hostile,
      entry("../admin", 8, 5),
      entry("-dash", 9, 5),
      entry("a".repeat(40), 10, 5),
      entry("noid", 0, 5),
      entry("nocommits", 11, 0),
      { ...entry("float", 12, 5), contributions: 1.5 },
      { type: "Anonymous", name: "someone", contributions: 4 },
      null,
      "text",
    ]);
    expect(people).toEqual([{ login: "ada", url: "https://github.com/ada", avatar: `https://avatars.githubusercontent.com/u/7?s=${AVATAR_PX}&v=4`, commits: 3 }]);
  });

  it("lists a person once even if GitHub repeats them", () => {
    expect(parseContributors([entry("Ada", 7, 3), entry("ada", 7, 3)])).toHaveLength(1);
  });

  it("refuses a reply that isn't a list", () => {
    expect(() => parseContributors({ message: "Not Found" })).toThrow();
  });
});
