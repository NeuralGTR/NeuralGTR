// What the daily look at Chromium's security releases says, with lists in the form of the real ones. It needs no engine.
import assert from "node:assert/strict";
import { test } from "node:test";

import { news } from "../scripts/chromium-news.mjs";

const NOW = Date.parse("2027-02-10T12:00:00Z");
const pinned = { release: "160.0.4+gabc1234+chromium-160.0.8195.60", archives: { "darwin-arm64": {}, "win32-x64": {} } };
const build = (chromium, when = "2027-02-01T05:00:00.000000Z", channel = "stable") => ({
  cef_version: `${chromium.split(".")[0]}.0.9+gdef5678+chromium-${chromium}`,
  chromium_version: chromium,
  channel,
  files: [{ type: "minimal", last_modified: when }],
});
const cef = (mac, win = mac) => ({ macosarm64: { versions: mac }, windows64: { versions: win } });
const release = (version, startTime = "2027-02-08T18:00:00Z", fraction = 1, endTime) => ({ version, fraction, serving: { startTime, ...(endTime && { endTime }) } });
const both = (...all) => ({ mac: all, win: all });
const stable = release("163.0.8300.20");

for (const [name, lists, act, says] of [
  ["nothing is newer", [cef([build("160.0.8195.60")]), both(stable, release("160.0.8195.60"))], false, /CEF has no newer build of 160\nChrome's own 160 is no newer/],
  ["CEF has a newer build of the same branch", [cef([build("160.0.8195.9"), build("160.0.8195.71", "2027-02-09T05:00:00Z")]), both(stable, release("160.0.8195.71"))], true, /TO DO: CEF has 160\.0\.8195\.71 for darwin-arm64, made 1 days ago/],
  ["CEF has it for one system only", [cef([build("160.0.8195.60")], [build("160.0.8195.71")]), both(stable, release("160.0.8195.71"))], true, /for win32-x64/],
  ["Chrome has a fix that CEF is still at", [cef([build("160.0.8195.60")]), both(stable, release("160.0.8195.71"))], false, /Chrome has 160\.0\.8195\.71 since 1 days ago, and CEF hasn't built it for every system yet/],
  ["CEF takes too long", [cef([build("160.0.8195.60")]), both(stable, release("160.0.8195.71", "2027-02-01T18:00:00Z"))], true, /TO DO: Chrome has .* since 8 days ago, and CEF still hasn't/],
  ["a release's number is one higher on one system", [cef([build("160.0.8195.60")]), { mac: [stable, release("160.0.8195.61")], win: [stable, release("160.0.8195.60")] }], false, /no newer/],
  ["the branch has ended", [cef([build("160.0.8195.60"), build("164.0.8350.40")]), both(stable, release("164.0.8350.44"), release("160.0.8195.99", undefined, 1, "2027-02-09T00:00:00Z"))], true, /TO DO: Chrome gives nobody 160 any more[^]*Chrome gives out 163 and 164[^]*CEF hasn't 163[^]*CEF has 164 for every system/],
  ["the branch goes to nobody, though it is in the list", [cef([build("160.0.8195.60")]), both(stable, release("160.0.8195.60", undefined, 0))], true, /nobody 160/],
  ["only a beta is newer", [cef([build("160.0.8195.60"), build("160.0.8195.71", undefined, "beta")]), both(stable, release("160.0.8195.60"))], false, /no newer build/],
])
  test(name, () => {
    const got = news(pinned, ...lists, NOW);
    assert.match(got.lines.join("\n"), says);
    assert.equal(got.act, act);
  });

// While a beta is pinned, that is said each time, and somebody has to act as soon as there is something better.
const testers = { ...pinned, beta: true, release: "164.1.0+gabc1234+chromium-164.0.8350.19" };
const older = [build("160.0.8195.60"), build("164.0.8350.19", undefined, "beta")];
for (const [name, lists, act, says] of [
  ["nothing better is there", [cef(older), both(stable)], false, /CEF hasn't 164 as stable yet\nChrome gives 164 to nobody but its testers yet/],
  ["the stable build is there for every system", [cef([...older, build("164.0.8350.40")]), both(stable, release("164.0.8350.40"))], true, /TO DO: CEF has 164 as stable for every system: 164\.0\.8350\.40\. It replaces the beta/],
  ["the stable build has the beta's version", [cef([...older, build("164.0.8350.19")]), both(stable)], true, /TO DO: CEF has 164 as stable/],
  ["it is there for one system only", [cef([...older, build("164.0.8350.19")], older), both(stable)], false, /CEF hasn't 164 as stable yet for win32-x64/],
  ["there is a newer beta", [cef([...older, build("164.0.8350.30", undefined, "beta")]), both(stable)], true, /TO DO: CEF has 164\.0\.8350\.30 for darwin-arm64/],
  ["Chrome has it as stable and CEF takes too long", [cef(older), both(stable, release("164.0.8350.40", "2027-02-01T18:00:00Z"))], true, /TO DO: Chrome has 164\.0\.8350\.40 since 8 days ago/],
  ["Chrome gives it to nobody any more", [cef(older), both(release("165.0.8400.1"))], true, /TO DO: Chrome gives nobody 164 any more/],
])
  test(`with a beta, ${name}`, () => {
    const got = news(testers, ...lists, NOW);
    assert.match(got.lines[0], /a BETA until/);
    assert.match(got.lines.join("\n"), says);
    assert.deepEqual([got.act, got.beta], [act, true]);
  });

test("a beta that chromium.json doesn't call one is an error", () => {
  const quiet = { ...pinned, archives: { "darwin-arm64": { file: "cef_binary_160_macosarm64_beta_minimal.tar.xz" } } };
  assert.throws(() => news(quiet, cef([build("160.0.8195.60")]), both(stable), NOW), /doesn't say so/);
  // Our own builds have CEF's version, and no "beta" in their names.
  const ours = { release: build("164.0.8350.19").cef_version, archives: { "darwin-arm64": { file: "cef_binary_164_macosarm64_minimal.tar.bz2" } } };
  assert.throws(() => news(ours, cef(older), both(stable), NOW), /doesn't say so/);
  assert.doesNotThrow(() => news(ours, cef([...older, build("164.0.8350.19")]), both(stable), NOW));
});

// An empty or changed list must never read as "nothing new".
for (const [name, ...lists] of [
  ["CEF's list lacks a system", { macosarm64: { versions: [build("160.0.8195.60")] } }, both(stable, release("160.0.8195.60"))],
  ["Chrome's list is empty", cef([build("160.0.8195.60")]), both()],
  ["Chrome's list lacks a system's releases", cef([build("160.0.8195.60")]), { mac: [release("160.0.8195.60")], win: [] }],
])
  test(`${name}: an error`, () => assert.throws(() => news(pinned, ...lists, NOW)));
