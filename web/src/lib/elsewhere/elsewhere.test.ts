import { describe, expect, it } from "vitest";

import { link, startLink, troubleFrom, type LinkEvent, type LinkState, type Plan } from "./machine";
import { cleanFolders } from "./protocol";
import { cleanTarget, sshConfigHosts, sshTarget, targetId, wslDistros } from "./target";

describe("what may be a target", () => {
  it.each([
    ["devbox", { kind: "ssh", host: "devbox" }],
    ["me@dev.example.com", { kind: "ssh", host: "me@dev.example.com" }],
    [" ssh://me@dev.example.com:2222/ ", { kind: "ssh", host: "me@dev.example.com", port: 2222 }],
    // Anything ssh could read as an option, or a shell as more than a name.
    ["-oProxyCommand=touch x", null],
    ["me@-oProxyCommand=x", null],
    ["host;id", null],
    ["host id", null],
    ["$(id)", null],
    ["host:99999", null],
    ["", null],
  ])("%s", (typed, want) => expect(sshTarget(typed)).toEqual(want));

  it.each([
    [{ kind: "wsl", distro: "Ubuntu-24.04" }, true],
    [{ kind: "wsl", distro: "--shutdown" }, false],
    [{ kind: "ssh", host: ["a"] }, false],
    [{ kind: "ssh", host: "a", port: "22" }, false],
    [null, false],
  ])("from the page: %j", (raw, ok) => expect(cleanTarget(raw) !== null).toBe(ok));

  it("names each one once", () => expect(targetId({ kind: "ssh", host: "a", port: 22 })).toBe("ssh:a:22"));
});

it("reads the names in an SSH config, not its patterns", () => {
  const text = 'Include config.d/*\nHost devbox  build-1\n  HostName 192.0.2.1\nhost = "quoted"\nHost *.internal !bad *\nMatch host x\nHost -evil';
  expect(sshConfigHosts(text)).toEqual({ hosts: ["devbox", "build-1", "quoted"], includes: ["config.d/*"] });
});

it("reads WSL's UTF-16 list", () => {
  const out = Buffer.from("\ufeffUbuntu\r\ndocker-desktop\r\nDebian\r\n", "utf16le");
  expect(wslDistros(out.subarray(2))).toEqual(["Ubuntu", "Debian"]);
});

const plan: Plan = { platform: "linux", arch: "x64", node: "24.1.0", dir: "/home/me/.neuralgtr", size: 100, version: "0.5.0" };
function run(events: ((s: LinkState) => LinkEvent)[]) {
  let state = startLink();
  let was = { live: false, links: 0, tries: 0 };
  let effects: unknown[] = [];
  for (const f of events) {
    const r = link(state, f(state), was);
    ({ state, was, effects } = r);
  }
  return { state, effects };
}
const open = () => ({ type: "open" }) as const;
const found = (installed: boolean) => (s: LinkState) => ({ type: "found", attempt: s.attempt, plan, installed }) as const;
const up = (s: LinkState) => ({ type: "up", attempt: s.attempt }) as const;
const ended = (trouble: "unreachable" | "host-key-changed" | "sign-in") => (s: LinkState) => ({ type: "ended", attempt: s.attempt, trouble, detail: "" }) as const;

describe("the connection", () => {
  it("installs nothing before a yes", () => {
    expect(run([open, found(false)])).toMatchObject({ state: { status: "asking" }, effects: [] });
    // Only the user's yes sends anything; no other event does.
    expect(run([open, found(false), (s) => ({ type: "installed", attempt: s.attempt })]).state.status).toBe("asking");
    expect(run([open, found(false), () => ({ type: "install" })]).effects).toEqual([{ type: "send-install", attempt: 1 }]);
  });
  it("comes back by itself after a drop, waiting longer each time", () => {
    expect(run([open, found(true), up, ended("unreachable")])).toMatchObject({ state: { status: "lost", tries: 1, wait: 1000 } });
    expect(run([open, found(true), up, ended("unreachable"), () => ({ type: "again" }), ended("unreachable")])).toMatchObject({ state: { status: "lost", tries: 2, wait: 2000 } });
    expect(run([open, found(true), up, ended("unreachable"), () => ({ type: "again" }), found(true), up]).state).toMatchObject({ status: "live", link: 2 });
  });
  it("doesn't try again when the first connection fails, or the host key changed", () => {
    expect(run([open, ended("sign-in")]).state.status).toBe("failed");
    expect(run([open, found(true), up, ended("host-key-changed")]).state.status).toBe("failed");
  });
  it("ignores what an older attempt says, and everything once closed", () => {
    expect(run([open, found(true), up, ended("unreachable"), () => ({ type: "again" }), () => ({ type: "up", attempt: 1 })]).state.status).toBe("lost");
    expect(run([open, () => ({ type: "close" }), () => ({ type: "open" })]).state.status).toBe("closed");
  });
});

it.each([
  ["Host key verification failed.", 255, "host-key"],
  ["@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@\nHost key verification failed.", 255, "host-key-changed"],
  ["me@h: Permission denied (publickey,password).", 255, "sign-in"],
  ["ssh: Could not resolve hostname h: nodename nor servname provided", 255, "unreachable"],
  ["bash: sh: command not found", 127, "unsupported"],
  ["", 1, "other"],
])("%s", (stderr, code, want) => expect(troubleFrom(stderr, code)).toBe(want));

it("takes a folder list only when it makes sense, and no name that could show as another", () => {
  const list = { path: "/home/me", home: "/home/me", parent: "/", folders: ["a", 3, "b\u202egpj", "c\nd"], more: false };
  expect(cleanFolders(list)).toEqual({ ...list, folders: ["a"] });
  for (const bad of [null, "x", {}, { ...list, path: "/home/me\n/other" }, { ...list, folders: "a" }]) expect(cleanFolders(bad)).toBeNull();
});
