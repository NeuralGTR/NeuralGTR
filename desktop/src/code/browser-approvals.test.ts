import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ answers: [] as number[], asked: [] as string[], always: new Map<string, string[]>() }));
vi.mock("../app-locale.js", () => ({ appLocale: () => "en" }));
vi.mock("../account.js", () => ({ accountService: () => "https://neuralgtr.com" }));
vi.mock("./browser-dialogs.js", () => ({
  plain: (s: string) => s,
  askNative: async (o: { message: string }) => {
    h.asked.push(o.message);
    return h.answers.shift() ?? 9;
  },
}));
vi.mock("./browser-store.js", () => ({
  alwaysAllowed: (p: string) => h.always.get(p) ?? [],
  allowAlways: (p: string, site: string) => void h.always.set(p, [...(h.always.get(p) ?? []), site]),
  forgetSites: (p?: string, site?: string) => {
    if (!p) h.always.clear();
    else h.always.set(p, site ? (h.always.get(p) ?? []).filter((s) => s !== site) : []);
  },
  projectsWithSites: () => [...h.always.keys()],
}));

import { allowedSites, forgetApprovals, requireAction, requireSite, siteAllowed, siteRefusal } from "./browser-approvals.js";

const one = { id: "one", name: "One" };
const two = { id: "two", name: "Two" };

beforeEach(() => {
  forgetApprovals();
  h.answers = [];
  h.asked = [];
});

describe("which sites the agent may use", () => {
  it("asks once per site and project, and not for the site's other pages", async () => {
    h.answers = [0, 1];
    await requireSite(one, "https://a.test/x", "read");
    await requireSite(one, "https://a.test/y", "act");
    expect(h.asked).toHaveLength(1);
    expect(siteAllowed(two, "https://a.test/x")).toBe(false);
    await requireSite(two, "https://a.test/x", "read");
    expect(allowedSites().map((s) => [s.project, s.always])).toEqual(expect.arrayContaining([["one", false], ["two", true]]));
    expect(allowedSites(one)).toHaveLength(1);
  });

  it("counts another scheme, port or subdomain as another site", async () => {
    h.answers = [1];
    await requireSite(one, "https://a.test/", "read");
    for (const url of ["http://a.test/", "https://a.test:8443/", "https://pay.a.test/", "https://a.test.evil.test/"]) expect(siteAllowed(one, url)).toBe(false);
  });

  it("throws on a no, and doesn't ask again right away", async () => {
    h.answers = [2];
    await expect(requireSite(one, "https://no.test/", "read")).rejects.toThrow(/didn't allow/);
    await expect(requireSite(one, "https://no.test/other", "act")).rejects.toThrow(/didn't allow/);
    expect(h.asked).toHaveLength(1);
  });

  it("never offers NeuralGTR's own site or something that isn't a web page", async () => {
    for (const url of ["https://neuralgtr.com/app", "chrome://settings", "file:///etc/passwd", "javascript:1"]) {
      expect(siteRefusal(url, "read")).toBeTruthy();
      await expect(requireSite(one, url, "read")).rejects.toThrow();
    }
    expect(h.asked).toEqual([]);
  });

  it("takes a site back, for that project only", async () => {
    h.answers = [1, 0, 0];
    await requireSite(one, "https://a.test/", "read");
    await requireSite(one, "https://b.test/", "read");
    await requireSite(two, "https://a.test/", "read");
    forgetApprovals(one, "https://a.test");
    for (const s of allowedSites(one)) forgetApprovals(one, s.site);
    expect(allowedSites(one)).toEqual([]);
    expect(allowedSites(two)).toHaveLength(1);
  });

  it("a session's worktree uses its project's sites", async () => {
    h.answers = [0];
    await requireSite(one, "https://a.test/", "read");
    expect(siteAllowed({ id: "wt", worktreeOf: "one" }, "https://a.test/")).toBe(true);
  });
});

describe("steps that may buy, send or delete", () => {
  it("are asked every time, whatever was answered before", async () => {
    h.answers = [0, 0, 1];
    const step = () => requireAction(one, "https://a.test/", { press: "click", label: "Buy now" });
    await step();
    await step();
    await expect(step()).rejects.toThrow(/didn't allow this step/);
    expect(h.asked).toHaveLength(3);
  });
});
