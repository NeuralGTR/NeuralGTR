import { describe, expect, it } from "vitest";

import { connectionChecks, type Facts, foundServers, isSessionReply, overall } from "./connection";

describe("foundServers", () => {
  const tabs = [
    { url: "https://news.test/a", title: "News", active: false },
    { url: "http://192.168.1.20:3000/app", title: "NeuralGTR", active: false },
    { url: "http://localhost:3000/", title: "NeuralGTR · Your private AI workspace", active: true },
    { url: "http://localhost:3000/features", title: "Features · NeuralGTR" },
    { url: "chrome://newtab", title: "NeuralGTR" },
  ];

  it("offers NeuralGTR tabs by origin, the one beside the panel first, each once", () => {
    expect(foundServers(tabs, "https://neuralgtr.example")).toEqual(["http://localhost:3000", "http://192.168.1.20:3000"]);
  });

  it("leaves out the server already in use and pages that aren't the web", () => {
    expect(foundServers(tabs, "http://localhost:3000")).toEqual(["http://192.168.1.20:3000"]);
  });

  it("needs NeuralGTR as a word in the title", () => {
    expect(foundServers([{ url: "https://x.test/", title: "NeuralGTRfan blog" }], "")).toEqual([]);
  });
});

describe("isSessionReply", () => {
  it("knows NeuralGTR's session answer from any other JSON", () => {
    expect(isSessionReply({ mode: "off", user: null })).toBe(true);
    expect(isSessionReply({ mode: "required" })).toBe(true);
    expect(isSessionReply({ ok: true })).toBe(false);
    expect(isSessionReply(null)).toBe(false);
  });
});

const fine: Facts = {
  host: "localhost:3000",
  paused: false,
  access: true,
  reachable: true,
  account: { mode: "off", email: null },
  model: { name: "Qwen3.5 9B", tools: true },
  pages: 1,
  desktop: { linked: true, connected: true },
};

describe("connectionChecks", () => {
  it("says everything works when it does", () => {
    const rows = connectionChecks(fine);
    expect(rows.every((r) => r.state === "ok")).toBe(true);
    expect(overall(rows)).toBe("ok");
  });

  it("puts what needs fixing first, each with the one thing to do", () => {
    const rows = connectionChecks({ ...fine, paused: true, model: { name: "M", tools: false } });
    expect(rows.slice(0, 2).map((r) => r.id)).toEqual(["paused", "model"]);
    expect(rows[0].action?.id).toBe("resume");
    expect(overall(rows)).toBe("fix");
  });

  it("asks for Chrome's access before anything that needs the server", () => {
    const rows = connectionChecks({ ...fine, access: false, reachable: null, account: null });
    expect(rows[0]).toMatchObject({ id: "server", state: "fix", action: { id: "allow" } });
    expect(rows.some((r) => r.id === "account" || r.id === "pages")).toBe(false);
  });

  it("an unreachable server offers to try again, and hides what depends on it", () => {
    const rows = connectionChecks({ ...fine, reachable: false });
    expect(rows[0]).toMatchObject({ id: "server", action: { id: "retry" } });
    expect(rows.some((r) => r.id === "pages")).toBe(false);
  });

  it("a guest where accounts are optional is fine, with sign-in offered", () => {
    const row = connectionChecks({ ...fine, account: { mode: "optional", email: null } }).find((r) => r.id === "account");
    expect(row).toMatchObject({ state: "info", action: { id: "sign-in" } });
  });

  it("no NeuralGTR tab open is fine, with a way to open one", () => {
    const row = connectionChecks({ ...fine, pages: 0 }).find((r) => r.id === "pages");
    expect(row).toMatchObject({ state: "info", action: { id: "open-server" } });
  });

  it("offers to pair the desktop app when it isn't linked", () => {
    const row = connectionChecks({ ...fine, desktop: { linked: false, connected: false } }).find((r) => r.id === "desktop");
    expect(row).toMatchObject({ state: "info", action: { id: "pair" } });
  });
});
