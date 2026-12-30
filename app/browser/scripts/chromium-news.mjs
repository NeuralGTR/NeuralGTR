// Whether the Chromium that chromium.json pins still gets Chrome's security fixes, and has them all:
//   node scripts/chromium-news.mjs
// It reads two public lists, the CEF project's builds and Chrome's releases, without an account. It ends with 1 when somebody has to act,
// and with 2 when a list couldn't be read. What to do then: docs/operations/chromium-updates.md.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DAY = 24 * 60 * 60 * 1000;
/** How long CEF may take for a fix that Chrome has before that is a matter of its own. It took 2 to 10 days from November 2026 on. */
const CEF_TAKES = 7;
/** CEF's names for the systems in chromium.json. */
export const SYSTEMS = { "darwin-arm64": "macosarm64", "darwin-x64": "macosx64", "linux-arm64": "linuxarm64", "linux-x64": "linux64", "win32-arm64": "windowsarm64", "win32-x64": "windows64" };

const milestone = (version) => Number(version.split(".")[0]);
function compare(a, b) {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}
const least = (all) => all.toSorted(compare)[0];

/**
 * What the lists say about the pinned build: lines to read, and whether somebody has to act.
 * `pinned` is chromium.json, `cef` CEF's index.json, and `chrome` Chrome's releases by system, `{version, fraction, serving}` each.
 */
export function news(pinned, cef, chrome, now) {
  const ours = /\+chromium-(\d+\.\d+\.\d+\.\d+)$/.exec(pinned.release)?.[1];
  if (!ours) throw new Error("chromium.json names no version of Chromium");
  const beta = pinned.beta === true;
  // Ours don't have it in their names, so CEF's list is asked too.
  const channels = Object.keys(pinned.archives).flatMap((system) => (cef[SYSTEMS[system]]?.versions ?? []).filter((v) => v.cef_version === pinned.release).map((v) => v.channel));
  const isBeta = Object.values(pinned.archives).some((a) => /_beta_/.test(a.file ?? "")) || (channels.length > 0 && !channels.includes("stable"));
  if (!beta && isBeta) throw new Error("chromium.json pins a beta and doesn't say so");
  const lines = [`Pinned: Chromium ${ours} (CEF ${pinned.release.split("+")[0]})${beta ? ", a BETA until CEF has the stable build" : ""}`];
  let act = false;
  const todo = (line) => {
    act = true;
    lines.push(`TO DO: ${line}`);
  };

  // A few users get a version early, and an old one stays in the list for none.
  const given = Object.values(chrome).map((all) => all.filter((r) => !r.serving.endTime && r.fraction >= 0.5));
  if (!given.length || given.some((all) => !all.length)) throw new Error("Chrome's list names no release that users get");
  const alive = [...new Set(given[0].map((r) => milestone(r.version)))].filter((m) => given.every((all) => all.some((r) => milestone(r.version) === m)));
  const builds = Object.keys(pinned.archives).map((system) => {
    const all = cef[SYSTEMS[system]]?.versions?.filter((v) => v.channel === "stable");
    if (!all?.length) throw new Error(`CEF's list has no stable build for ${system}`);
    // Only who is on a beta is told of a newer one.
    const betas = beta ? cef[SYSTEMS[system]].versions.filter((v) => v.channel === "beta") : [];
    return { system, all, betas };
  });
  const newest = (all, m) => all.filter((v) => milestone(v.chromium_version) === m).toSorted((a, b) => compare(b.chromium_version, a.chromium_version))[0];
  const made = (v) => Math.max(...v.files.map((f) => Date.parse(f.last_modified)));
  const ago = (time) => `${Math.floor((now - time) / DAY)} days ago`;

  const m = milestone(ours);
  if (beta) {
    const [has, not] = [builds.filter((b) => newest(b.all, m)), builds.filter((b) => !newest(b.all, m))];
    if (!not.length) todo(`CEF has ${m} as stable for every system: ${least(has.map((b) => newest(b.all, m).chromium_version))}. It replaces the beta`);
    else lines.push(`CEF hasn't ${m} as stable yet${has.length ? ` for ${not.map((b) => b.system).join(", ")}` : ""}`);
  }
  if (beta && alive.every((other) => other < m)) lines.push(`Chrome gives ${m} to nobody but its testers yet`);
  else if (!alive.includes(m)) {
    todo(`Chrome gives nobody ${m} any more, so it gets no fixes. Chrome gives out ${alive.toSorted((a, b) => a - b).join(" and ")}.`);
    for (const other of alive) {
      const has = builds.map((b) => newest(b.all, other));
      if (has.every(Boolean)) lines.push(`CEF has ${other} for every system we pin: ${least(has.map((v) => v.chromium_version))}`);
      else lines.push(`CEF hasn't ${other} for every system we pin`);
    }
  }

  const later = builds.map(({ system, all, betas }) => ({ system, build: newest([...all, ...betas], m) })).filter((b) => b.build && compare(b.build.chromium_version, ours) > 0);
  if (later.length)
    for (const { system, build } of later) todo(`CEF has ${build.chromium_version} for ${system}, made ${ago(made(build))}: ${build.cef_version}`);
  else lines.push(`CEF has no newer build of ${m}`);

  // One release has another last number on each system, so the lowest counts.
  if (alive.includes(m)) {
    const fix = least(given.map((all) => all.map((r) => r.version).filter((v) => milestone(v) === m).toSorted(compare).at(-1)));
    const has = least(builds.map(({ all }) => newest(all, m)?.chromium_version ?? "0.0.0.0"));
    if (compare(fix, ours) <= 0) lines.push(`Chrome's own ${m} is no newer`);
    else {
      const since = Math.min(...Object.values(chrome).flat().filter((r) => r.version === fix && r.fraction > 0).map((r) => Date.parse(r.serving.startTime)));
      const line = `Chrome has ${fix} since ${ago(since)}`;
      if (compare(has, fix) >= 0) lines.push(line);
      else if (now - since > CEF_TAKES * DAY) todo(`${line}, and CEF still hasn't built it for every system`);
      else lines.push(`${line}, and CEF hasn't built it for every system yet`);
    }
  }
  return { act, beta, lines };
}

async function json(address) {
  const reply = await fetch(address, { signal: AbortSignal.timeout(120_000) });
  if (!reply.ok) throw new Error(`${new URL(address).host} answered ${reply.status}`);
  return reply.json();
}

/** The newest releases of Chrome's two channels on a system. */
async function released(system) {
  const of = (channel) => json(`https://versionhistory.googleapis.com/v1/chrome/platforms/${system}/channels/${channel}/versions/all/releases?order_by=starttime%20desc&page_size=200`);
  return (await Promise.all([of("stable"), of("extended")])).flatMap((r) => r.releases ?? []);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const pinned = JSON.parse(readFileSync(new URL("../chromium.json", import.meta.url), "utf8"));
    const [cef, mac, win] = await Promise.all([json("https://cef-builds.spotifycdn.com/index.json"), released("mac"), released("win")]);
    const { act, beta, lines } = news(pinned, cef, { mac, win }, Date.now());
    console.log(lines.join("\n"));
    // A run that passes says it too, where GitHub shows it above the log.
    if (beta && process.env.GITHUB_ACTIONS) console.log(`::warning title=The built-in browser runs on a beta::${lines[0]}`);
    if (act) console.log("What to do: docs/operations/chromium-updates.md");
    process.exitCode = act ? 1 : 0;
  } catch (e) {
    console.error(`The lists couldn't be read: ${e.message}`);
    process.exitCode = 2;
  }
}
