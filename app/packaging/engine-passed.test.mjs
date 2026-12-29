// That no release goes out with a browser engine whose tests didn't pass on its commit: node --test app/packaging/engine-passed.test.mjs.
// GitHub is played by a server on this computer.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { test } from "node:test";

const COMMIT = "a".repeat(40);
const OTHERS = ["ubuntu-latest", "ubuntu-24.04-arm", "windows-latest", "windows-11-arm", "macos-26-intel"].map((o) => `Browser engine (${o})`);
const MAC = "Browser engine (macOS)";
const run = (id, jobs, more = {}) => ({ id, run_number: id, head_sha: COMMIT, event: "workflow_dispatch", jobs, ...more });
const all = (names, conclusion) => names.map((name) => ({ name, conclusion }));
const good = () => ({ "browser-engine.yml": [run(1, all(OTHERS, "success"))], "ci.yml": [run(2, all([MAC, "Web"], "success"))] });

async function said(github, env = {}) {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, "http://x");
    const workflow = /\/actions\/workflows\/([^/]+)\/runs$/.exec(pathname)?.[1];
    const jobs = /\/actions\/runs\/(\d+)\/jobs$/.exec(pathname)?.[1];
    const body = github && (workflow ? { workflow_runs: github[workflow] } : { jobs: Object.values(github).flat().find((r) => r.id === Number(jobs))?.jobs });
    response.writeHead(body ? 200 : 500, { "Content-Type": "application/json" }).end(JSON.stringify(body ?? {}));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const child = spawn(process.execPath, [path.join(import.meta.dirname, "engine-passed.mjs")], {
    env: { PATH: process.env.PATH, GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`, GITHUB_REPOSITORY: "a/b", GITHUB_SHA: COMMIT, GITHUB_TOKEN: "made-up", ...env },
  });
  let words = "";
  for (const from of [child.stdout, child.stderr]) from.on("data", (d) => (words += d));
  const code = await new Promise((r) => child.on("close", r));
  server.close();
  return { ok: code === 0, words };
}

test("it passes when every system's tests did, also when a newer run left them out", async () => {
  assert.ok((await said(good())).ok);
  const github = good();
  github["ci.yml"].push(run(9, all([MAC], "skipped"), { event: "push" }));
  assert.ok((await said(github)).ok);
});

test("whatever isn't a pass on this commit refuses the release and is named", async () => {
  const cases = {
    "one system failed": (g) => (g["browser-engine.yml"][0].jobs[3].conclusion = "failure"),
    "one still runs": (g) => (g["browser-engine.yml"][0].jobs[0].conclusion = null),
    "one isn't there": (g) => g["browser-engine.yml"][0].jobs.pop(),
    "only skipped": (g) => (g["ci.yml"][0].jobs[0].conclusion = "skipped"),
    "no run": (g) => (g["ci.yml"] = []),
    "another commit's": (g) => (g["ci.yml"][0].head_sha = "b".repeat(40)),
    "a pull request's": (g) => (g["ci.yml"][0].event = "pull_request"),
    "a newer one failed": (g) => g["ci.yml"].push(run(9, all([MAC], "failure"))),
  };
  for (const [name, change] of Object.entries(cases)) {
    const github = good();
    change(github);
    const { ok, words } = await said(github);
    assert.ok(!ok, name);
    assert.match(words, /Browser engine \(/, name);
  }
});

test("without an answer, a token or a commit it refuses too", async () => {
  assert.ok(!(await said(null)).ok);
  assert.ok(!(await said({})).ok);
  assert.ok(!(await said(good(), { GITHUB_TOKEN: "" })).ok);
  assert.ok(!(await said(good(), { GITHUB_SHA: "main" })).ok);
});

test("the jobs are called that in the workflows", () => {
  const workflows = path.join(import.meta.dirname, "..", "..", ".github", "workflows");
  const engine = readFileSync(path.join(workflows, "browser-engine.yml"), "utf8");
  assert.match(engine, /name: Browser engine \(\$\{\{ matrix\.os \}\}\)/);
  for (const name of OTHERS) assert.ok(engine.includes(/\((.*)\)/.exec(name)[1]), name);
  assert.ok(readFileSync(path.join(workflows, "ci.yml"), "utf8").includes(`name: ${MAC}`));
});

test("a system on which websites open is one whose tests a release asks for", () => {
  const JOBS = {
    macos: { aarch64: MAC, x86_64: "Browser engine (macos-26-intel)" },
    linux: { aarch64: "Browser engine (ubuntu-24.04-arm)", x86_64: "Browser engine (ubuntu-latest)" },
    windows: { aarch64: "Browser engine (windows-11-arm)", x86_64: "Browser engine (windows-latest)" },
  };
  const asked = readFileSync(path.join(import.meta.dirname, "engine-passed.mjs"), "utf8");
  const app = readFileSync(path.join(import.meta.dirname, "..", "crates", "ngtr-native", "src", "main.rs"), "utf8");
  const list = /const WEBSITES: &\[\(&str, &str\)\] = &\[([^\]]*)\];/.exec(app);
  assert.ok(list, "WEBSITES can't be read");
  const systems = [...list[1].matchAll(/"([^"]*)",\s*"([^"]*)"/g)];
  assert.equal(systems.length, list[1].split("(").length - 1);
  for (const [, system, processor] of systems) assert.ok(asked.includes(`"${JOBS[system]?.[processor]}"`), `${system} ${processor}`);
});

test("a release builds nothing of the native app before that was asked, and makes no draft without it", () => {
  const release = readFileSync(path.join(import.meta.dirname, "..", "..", ".github", "workflows", "desktop-builds.yml"), "utf8").replaceAll("\r\n", "\n");
  const job = (name) => new RegExp(`^  ${name}:\\n((?:(?:    .*)?\\n)+)`, "m").exec(release)[1];
  const first = job("native-shared");
  assert.match(first, /^ {8}run: node app\/packaging\/engine-passed\.mjs$/m);
  assert.doesNotMatch(first, /continue-on-error/);
  assert.match(job("native-engine"), /needs: native-shared\n/);
  assert.match(job("native"), /needs: \[native-shared, native-engine\]/);
  assert.match(job("release"), /needs: \[.*\bnative\b.*\]/);
});
