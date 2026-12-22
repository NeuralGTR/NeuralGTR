/**
 * The connection to another computer, against a stand-in `ssh` on PATH that runs the command here, in a home folder of
 * its own: the command line it gets, the real script on the far side, installing, messages, a drop and the refusals.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LinkState } from "@/lib/elsewhere/machine";

import { connectElsewhere, packageFrom, targetCommand, terminalCommand, type Elsewhere } from "./elsewhere.js";
import { sshHosts } from "./elsewhere-hosts.js";

// The far side runs `sh`, and is macOS or Linux; nothing here is about Windows as the other computer.
const posix = process.platform !== "win32";
let tmp = "";
let home = "";
let link: Elsewhere | null = null;
const states: LinkState[] = [];
const got: string[] = [];

/** Stands in for ngtr's file: says hello, answers calls with their channel, and leaves when told to. */
const NGTR = `
process.stdout.write('{"t":"hello","protocol":"agent-protocol/v1","argv":'+JSON.stringify(process.argv.slice(2))+'}\\n');
require("node:readline").createInterface({input:process.stdin}).on("line",(l)=>{
  const m=JSON.parse(l);
  if(m.channel==="die")process.exit(1);
  if(m.channel==="garble")process.stdout.write('{"t":"reply","id":-'+"\\n");
  process.stdout.write(JSON.stringify({t:"reply",id:m.id,ok:true,value:m.channel})+"\\n");
});`;

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-elsewhere-")));
  home = path.join(tmp, "far home");
  mkdirSync(home);
  writeFileSync(path.join(tmp, "ngtr.cjs"), NGTR);
  states.length = 0;
  got.length = 0;
  vi.stubEnv("PATH", `${tmp}${path.delimiter}${process.env.PATH}`);
});
afterEach(() => {
  link?.close();
  link = null;
  vi.unstubAllEnvs();
  rmSync(tmp, { recursive: true, force: true });
});

/** `ssh` as a script: keeps its arguments, then `body`; `"$last"` is the command for the other computer. */
const ssh = (body: string) => {
  const file = path.join(tmp, "ssh");
  writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' "$@" > '${tmp}/args'\nfor last; do :; done\n${body}\n`);
  chmodSync(file, 0o755);
};
const RUN = () => `HOME='${home}' SHELL=/bin/sh PATH='${path.dirname(process.execPath)}':/usr/bin:/bin exec sh -c "$last"`;
const start = () => {
  link = connectElsewhere({ target: { kind: "ssh", host: "devbox" }, pack: packageFrom(path.join(tmp, "ngtr.cjs"), "0.5.0"), ask: false, onState: (s) => states.push(s), onMessage: (l) => got.push(l) });
  return link;
};
const until = (status: LinkState["status"]) => vi.waitFor(() => expect(link?.state().status).toBe(status), { timeout: 15_000, interval: 20 });

describe("the command line", () => {
  it("leaves ssh's own checks alone and can't be given options by a name", () => {
    const [cmd, args] = targetCommand({ kind: "ssh", host: "me@devbox", port: 2222 }, "x", { ask: false });
    expect(cmd).toBe("ssh");
    expect(args.join(" ")).not.toMatch(/StrictHostKeyChecking|UserKnownHostsFile|password|-A\b/i);
    expect(args).toContain("BatchMode=yes");
    expect(args.slice(-3)).toEqual(["--", "me@devbox", "sh -c 'x'"]);
  });
  it("quotes a folder for the far shell", () => {
    expect(terminalCommand({ kind: "ssh", host: "h" }, "~/it's; rm x", [])[1].at(-1)).toBe(`.neuralgtr/remote/ngtr --dir 'it'\\''s; rm x'`);
    expect(terminalCommand({ kind: "wsl", distro: "Ubuntu" }, "~/a b", ["-c"])).toEqual(["wsl.exe", ["-d", "Ubuntu", "--cd", "~", "--exec", ".neuralgtr/remote/ngtr", "--dir", "a b", "-c"]]);
  });
});

it("lists the names in the SSH config and what it includes", () => {
  mkdirSync(path.join(home, ".ssh", "config.d"), { recursive: true });
  writeFileSync(path.join(home, ".ssh", "config"), "Include config.d/*\nInclude config\nHost one\n");
  writeFileSync(path.join(home, ".ssh", "config.d", "work"), "Host two *.x\n");
  expect(sshHosts(home)).toEqual(["one", "two"]);
  expect(sshHosts(path.join(tmp, "nobody"))).toEqual([]);
});

describe.runIf(posix)("the connection", () => {
  it("asks, installs, connects, and finds it there the next time", async () => {
    ssh(`echo 'Welcome to devbox'\n${RUN()}`);
    const l = start();
    await until("asking");
    const s = l.state();
    const dir = s.status === "asking" ? s.plan.dir : "";
    expect(dir.startsWith(path.join(home, ".neuralgtr", "remote", "0.5.0-"))).toBe(true);
    // Nothing is written before the yes.
    expect(existsSync(path.join(home, ".neuralgtr"))).toBe(false);
    l.install();
    await until("live");
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(readFileSync(path.join(dir, "ngtr.cjs"), "utf8")).toBe(NGTR);
    expect(JSON.parse(got[0]).argv).toEqual(["elsewhere-bridge"]);
    // The small command for a person, in a home folder with a space.
    expect(statSync(path.join(home, ".neuralgtr", "remote", "ngtr")).mode & 0o777).toBe(0o700);
    l.close();
    start();
    await until("live");
    expect(states.filter((x) => x.status === "asking")).toHaveLength(1);
  });

  it("keeps the app's own calls apart from the page's", async () => {
    ssh(RUN());
    const l = start();
    await until("asking");
    l.install();
    await until("live");
    await expect(l.ask("elsewhere:open", { path: "~" })).resolves.toBe("elsewhere:open");
    const before = got.length;
    l.send({ t: "call", id: 1, channel: "code:info" });
    await vi.waitFor(() => expect(got.length).toBe(before + 1));
    for (const bad of [{ t: "call", id: 2, channel: "elsewhere:open", arg: { path: "/" } }, { t: "call", id: -1, channel: "code:info" }, { t: "run" }, "run"]) expect(() => l.send(bad)).toThrow("Not allowed.");
  });

  it("isn't brought down by an answer that isn't one", async () => {
    ssh(RUN());
    const l = start();
    await until("asking");
    l.install();
    await until("live");
    expect(await l.ask("garble", {})).toBe("garble");
  });

  it("comes back after a drop", async () => {
    ssh(RUN());
    const l = start();
    await until("asking");
    l.install();
    await until("live");
    l.send({ t: "call", id: 1, channel: "die" });
    await until("lost");
    expect(() => l.send({ t: "call", id: 2, channel: "code:info" })).toThrow("Not connected");
    l.retry();
    await until("live");
    expect(l.state()).toMatchObject({ link: 2 });
  });

  it("installs again when the file there was changed", async () => {
    ssh(RUN());
    start();
    await until("asking");
    link!.install();
    await until("live");
    const plan = states.find((s) => s.status === "asking");
    link!.close();
    writeFileSync(path.join(plan?.status === "asking" ? plan.plan.dir : "", "ngtr.cjs"), "something else");
    start();
    await until("asking");
  });

  it.each([
    ["echo 'Host key verification failed.' >&2; exit 255", "host-key"],
    ["echo 'me@devbox: Permission denied (publickey).' >&2; exit 255", "sign-in"],
    [`echo '@ngtr {"t":"no-node"}'; exit 3`, "no-node"],
    [`echo '@ngtr {"t":"old-node","node":"18.1.0"}'; exit 3`, "old-node"],
    // A hostile computer: a plan that isn't one, and a hello before anything was agreed.
    [`echo '@ngtr {"t":"found","platform":"linux","arch":"x64; rm","node":"24","dir":"/"}'; sleep 5`, "other"],
    [`echo '{"t":"hello","protocol":"agent-protocol/v1"}'; exit 0`, "other"],
  ])("says why: %s", async (body, trouble) => {
    ssh(body);
    start();
    await until("failed");
    expect(link!.state()).toMatchObject({ trouble });
    expect(got).toEqual([]);
  });

  it("says when there is no ssh", async () => {
    vi.stubEnv("PATH", tmp);
    start();
    await until("failed");
    expect(link!.state()).toMatchObject({ trouble: "no-program" });
  });
});
